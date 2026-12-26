- Analytics(posthog), notification module(sendgrid or resend)
- Reparare filtre automate
- Upload bannere

## Importul catalogului din LRK Management

Configurează `LRK_MANAGEMENT_URL` și `LRK_WEBSITE_INTEGRATION_TOKEN` doar în backend. Tokenul de serviciu trebuie să coincidă cu cel din LRK Management.

Rulează primul import din directorul backendului, folosind baza Medusa aleasă pentru test.

```sh
yarn medusa exec ./src/scripts/sync-lrk-catalog.ts title "Tricou VLBL"
```

În imaginea Medusa compilată, folosește calea `./src/scripts/sync-lrk-catalog.js`. Dacă mai multe listări au același titlu, folosește argumentele `id <id-listare-LRK>`. Comanda întoarce ID-ul Medusa, starea și numărul variantelor. Repetarea păstrează ID-ul produsului. Modul cu titlu sau ID citește un singur produs din catalogul primit și nu retrage alte produse. Fără argumente, comanda reconciliază toate listările.

Produsele noi intră în `Draft`, cu variantele aprobate în LRK și gestiunea stocului dezactivată în Medusa. Prețurile, descrierea și fotografiile se completează în Medusa. La eliminarea unei listări din LRK, sincronizarea completă retrage produsul din magazin și îi păstrează conținutul. Dacă o listare reapare sau primește variante noi fără preț, verifică produsul în Medusa înainte de republicare.

După proba de import, `LRK_CATALOG_AUTO_SYNC=true` activează sincronizarea la fiecare cinci minute. Un răspuns `304` păstrează catalogul deja importat. Un răspuns invalid sau indisponibil oprește rularea, fără să interpreteze eroarea ca retragere a catalogului.
