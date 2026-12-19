# 🤖 Guide LLM — configurer l'agent du club (240)

L'agent (`src/agent.js`, page `/agent.html`, panneau 🤖 de la table de marque) appelle un LLM via une API **OpenAI-compatible** (`/chat/completions` + tools). La configuration se fait **uniquement par variables d'environnement** (secrets Fly), lues à chaque requête — aucun redéploiement de code n'est nécessaire après un changement de secret.

## Variables

| Env | Rôle | Défaut |
|---|---|---|
| `LLM_PROVIDER` | `mistral` \| `groq` \| `openrouter` \| `gemini` \| `ollama` \| `stub` \| `off` | `mistral` |
| `LLM_API_KEY` | clé (ou clé spécifique du provider ci-dessous) | aucune → 503 « Clé LLM absente » |
| `LLM_MODEL` | modèle | par provider (voir tableau) |
| `AGENT_RATE_MAX` | nb max de messages agent par compte et par fenêtre (429 au-delà) | `10` |
| `AGENT_RATE_WINDOW_MS` | fenêtre du rate limit agent, en ms | `600000` (10 min) |
| `AGENT_QUOTA_MSGS` | plafond mensuel de **messages** LLM par club (429 « Quota LLM du club atteint » au-delà, audit `agent_quota_260`) ; `0` = illimité ; override par club via `quotas_json.agent_msgs` | `5000` |

Clés spécifiques acceptées : `MISTRAL_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`/`GOOGLE_API_KEY`. `OLLAMA_BASE` pour Ollama (défaut `http://localhost:11434`). `stub` = provider déterministe sans réseau (utilisé en CI via `tests.yml`, aucun coût). `off` = agent désactivé (503 « LLM désactivé »).

## Fournisseurs — statut des tiers gratuits (vérifié déc. 2026)

| Provider | Gratuit en déc. 2026 ? | Clé | Modèle par défaut | Notes |
|---|---|---|---|---|
| **Mistral La Plateforme** (`api.mistral.ai`) | **Non** — le mode Free ne inclut plus l'API : toute requête renvoie **HTTP 402** (code 2314) tant que le pay-as-you-go prépayé n'est pas activé. | `sk-…` | `mistral-small-latest` | Hébergement UE, opt-out d'entraînement + DPA possibles. Pour l'utiliser : Admin Panel → Billing, ajoute des crédits prépayés (ex. 5–10 €) + active le PAYG + pose une **spending limit** par workspace/clé. Coût indicatif `mistral-small-latest` ≈ 0,20 €/M tokens en entrée. |
| **Groq** | **Oui** (rate limits généreux) | `gsk_…` (console.groq.com) | `llama-3.3-70b-versatile` | Rapide, très fiable en gratuit. Data policy Groq à lire (prompt confidentiality). |
| **OpenRouter `:free`** | **Oui** (routes `:free`, rotatives) | `sk-or-…` (openrouter.ai/keys) | `mistralai/mistral-small-3.1-24b-instruct:free` | Sert notamment le modèle **Mistral open-weights** gratuitement. Poser `LLM_MODEL=<modele>:free`. |
| **Google Gemini** (AI Studio) | **Oui** (RPM/TPM/RPD par projet) ; en EEA **pas d'entraînement** sur les données, même en gratuit | `GEMINI_API_KEY` (aistudio.google.com/apikey) | `gemini-3.8-flash` | Data residency à vérifier selon la région du projet. |
| **Ollama** (self-hosté) | Oui mais **à soi** (GPU propre) | aucune | `mistral-small` | `OLLAMA_BASE=http://…`. |
| OpenAI / Anthropic | Non (crédits prépayés obligatoires) | — | — | Non supporté en gratuit. |

**Recommandation déc. 2026** : pour tester gratuitement → **Groq** ou **OpenRouter `:free`** (ou Gemini). Pour la prod UE avec contrat → **Mistral** en prépayé avec spending limit.

## Procédure — app de test

```bash
# ex. Groq (gratuit) :
fly secrets set LLM_PROVIDER=groq GROQ_API_KEY=gsk_… -a ebpc-tournoi-billard-test
# ou OpenRouter :free (modèle Mistral open-weights) :
fly secrets set LLM_PROVIDER=openrouter OPENROUTER_API_KEY=sk-or-… LLM_MODEL=mistralai/mistral-small-3.1-24b-instruct:free -a ebpc-tournoi-billard-test
# ou Mistral payant : LLM_API_KEY=sk-… (LLM_PROVIDER=mistral est le défaut)
fly secrets list -a ebpc-tournoi-billard-test   # noms uniquement, jamais les valeurs
```

`fly secrets set` déclenche une nouvelle release (redémarrage auto) ; sinon `fly apps restart -a ebpc-tournoi-billard-test`. Vérification : `/agent.html` sur https://ebpc-tournoi-billard-test.fly.dev → « résume l'état du club » doit répondre (plus de « Clé LLM absente »). Logs : `fly logs -a ebpc-tournoi-billard-test` (erreurs agent en `[AGENT] …`).

## Procédure — prod (au « go prod »)

```bash
fly secrets set LLM_API_KEY=sk-… -a ebpc-tournoi-billard   # clé dédiée prod, workspace séparé
```

## Dépannage (les 503 vus dans la bulle de l'agent)

| HTTP | Signification | Action |
|---|---|---|
| 401 | clé invalide / mauvais workspace | recrée la clé dans le bon workspace (console provider → API keys) |
| **402** | **crédits/plan insuffisants** (Mistral Free mode = plus d'API depuis déc. 2026, code 2314) | ajoute des crédits prépayés + PAYG + spending limit, **ou** passe sur Groq / OpenRouter `:free` / Gemini |
| 429 | rate limit (trop de requêtes/s) | attends quelques secondes ; message « Limite de débit LLM atteinte » |
| 404 | modèle inconnu sur ce compte | change `LLM_MODEL` (vérifie les limites par modèle dans la console) |
| 5xx | panne côté provider | réessaie ; message « LLM indisponible (HTTP …) » |

La CI reste en `LLM_PROVIDER=stub` : **aucun appel payant** dans les tests.

## RGPD & sécurité

- La clé n'est envoyée qu'en `Authorization: Bearer` vers le endpoint du provider choisi, **jamais loguée**, jamais dans le repo → **secrets Fly uniquement** (`fly secrets set`), jamais dans `fly.toml` `[env]` ni dans git.
- Workspaces et clés **séparés dev/test et prod**, avec spending limit par workspace et par clé (Admin Panel → Billing).
- Mistral : hébergement UE (`api.mistral.ai`), opt-out d'entraînement et DPA dans l'Admin Panel. Groq / OpenRouter / Gemini : lire leurs data policies ; Gemini en EEA n'entraîne pas sur les prompts même en gratuit.
- Les conversations de l'agent restent scopées au club (`agent_msg.club_id`) ; les actions ne s'exécutent que sur clic d'un admin (240).
