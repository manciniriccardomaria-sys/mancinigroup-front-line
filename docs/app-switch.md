# Switch tra Frontline ed Energia

Il pulsante nella testata apre l’altro gestionale. Se lo scambio è attivo, la funzione Firebase usa la sessione del gestionale di partenza e restituisce un token di accesso per l’UID già registrato nel gestionale di destinazione. Entrambi gli account devono avere lo stesso indirizzo verificato e il profilo Energia deve essere attivo. Un gestionale aperto con un altro profilo richiede prima di uscire da quel profilo.

## Attivazione

1. Crea un service account di esecuzione per la funzione in `gen-lang-client-0773217916` e un service account firmatario in ciascuno dei due progetti Firebase. Usa le credenziali gestite da Google e abilita l’API IAM Service Account Credentials per la firma.
2. Assegna al service account di esecuzione `roles/firebaseauth.viewer` nei due progetti e il permesso di leggere i documenti `appAccess` in Firestore Energia (`datastore.entities.get`). Concedi allo stesso account `iam.serviceAccounts.signBlob` su ciascuno dei firmatari. [Configurazione dei firmatari Firebase](https://firebase.google.com/docs/auth/admin/create-custom-tokens#using_a_service_account_id)
3. Imposta i parametri della funzione all’atto del deploy. Per tenere locale la configurazione puoi usare `functions/.env.gen-lang-client-0773217916`.

   | Parametro | Valore |
   | --- | --- |
   | `APP_SWITCH_RUNTIME_ACCOUNT` | Service account di esecuzione |
   | `APP_SWITCH_FRONTLINE_SIGNER` | Firmatario del progetto Frontline |
   | `APP_SWITCH_ENERGIA_SIGNER` | Firmatario del progetto Energia |
   | `APP_SWITCH_ALLOWED_EMAILS` | Indirizzi autorizzati allo switch, separati da virgole. Usa i profili autorizzati in entrambi i gestionali. |

4. Pubblica solo la funzione con `firebase deploy --only functions:app-switch --project gen-lang-client-0773217916`.
5. Imposta la variabile GitHub Actions `APP_SWITCH_ENDPOINT` nei repository Frontline ed Energia con l’URL HTTPS restituito dal deploy, quindi esegui le due build di Pages.
6. Verifica entrambe le direzioni con un account abilitato. In un browser con sessione attiva soltanto in Frontline, premi **Passa a Energia** e verifica il profilo di arrivo. Ripeti partendo da Energia con la sessione Frontline chiusa. Verifica anche il comportamento con un account diverso già aperto nel gestionale di destinazione.

Se la variabile GitHub è assente, il pulsante apre l’altro gestionale con la sessione che il browser ha già salvato o con il suo login abituale. L’uscita da un gestionale riguarda la sua sessione.
