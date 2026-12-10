# Switch tra Frontline ed Energia

I pulsanti sono disponibili dopo l’accesso. La funzione Firebase richiede un account attivo in ciascun progetto, lo stesso indirizzo email, l’autorizzazione Frontline e un profilo Energia attivo. I ruoli continuano a essere determinati dal gestionale di destinazione.

Se entrambe le sessioni sono già aperte nello stesso browser, il collegamento avviene al primo switch. Se manca una sessione e i due indirizzi erano già verificati da Firebase, il primo passaggio è comunque automatico. Negli altri casi si usa il login abituale nell’altro gestionale una volta. Dopo il collegamento il browser conserva una ricevuta firmata per i passaggi successivi. La ricevuta è valida soltanto per quegli UID e finché gli account restano autorizzati e le loro sessioni non vengono revocate. Un gestionale aperto con un altro profilo richiede prima di uscire da quel profilo.

## Schede aperte

Lo switch porta in primo piano la scheda che era stata aperta dallo stesso flusso. Per le schede aperte separatamente, individua la destinazione e vi completa il passaggio senza aprire un’altra scheda. Se il browser limita la messa a fuoco, compare un avviso con la scheda da selezionare. Il collegamento usa un service worker limitato a `/app-switch-tab/` che inoltra le richieste alle schede esistenti senza modificare la cache delle app.

## Configurazione

1. Configura i firmatari nei due progetti e il service account di esecuzione. Il runtime usa `roles/firebaseauth.viewer` nei due progetti, lettura singola di documenti (`datastore.entities.get`) in Energia e `iam.serviceAccounts.signBlob` sui firmatari. [Configurazione dei firmatari Firebase](https://firebase.google.com/docs/auth/admin/create-custom-tokens#using_a_service_account_id)
2. Imposta i parametri `APP_SWITCH_RUNTIME_ACCOUNT`, `APP_SWITCH_FRONTLINE_SIGNER` e `APP_SWITCH_ENERGIA_SIGNER`. Conserva la chiave casuale a 256 bit come secret Firebase `APP_SWITCH_LINK_SECRET`. La rotazione del secret invalida i collegamenti salvati.
3. Pubblica solo la funzione con `firebase deploy --only functions:app-switch --project gen-lang-client-0773217916`.
4. Configura l’URL della funzione in `APP_SWITCH_ENDPOINT` nei due repository GitHub e pubblica entrambe le build Pages. La funzione usa lo stesso elenco di profili autorizzati del frontend Frontline.

Se la variabile GitHub è assente, il pulsante apre l’altro gestionale con la sessione salvata o con il suo login abituale. L’uscita da un gestionale riguarda la sua sessione.
