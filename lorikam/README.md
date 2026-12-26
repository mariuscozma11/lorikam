- Analytics(posthog), notification module(sendgrid or resend)
- Reparare filtre automate
- Upload bannere

## Importul catalogului din LRK Management

Configurează `LRK_MANAGEMENT_URL` și `LRK_WEBSITE_INTEGRATION_TOKEN` doar în backend. Tokenul de serviciu trebuie să coincidă cu cel din LRK Management.

### Pilotul Tricou VLBL

1. Pentru aprobare, salvează ca manifest JSON **obiectul listării** `Tricou VLBL` dintr-un export LRK obținut separat. Păstrează `id`, `type`, `title`, `published` și toate câmpurile celor 36 de obiecte din `variants`. Confirmă 14 variante pentru bărbați, 12 pentru femei, 10 pentru copii, în alb și negru. Trimite pentru aprobare ID-ul listării și amprenta SHA-256 a fișierului. Fișierul conține doar listarea aprobată. Păstrează tokenul în configurația backendului.
2. Înainte de rulare, verifică aprobarea explicită pentru pilot, amprenta fișierului, commitul instalat, serviciul și baza de date Medusa vizate și URL-ul HTTPS al LRK. Verifică existența canalului de vânzări și a profilului de livrare implicite. Dezactivează `LRK_CATALOG_AUTO_SYNC` pe toate instanțele Medusa și încheie sincronizările deja pornite. Suspendă editările administrative pentru produs pe durata operațiunii. Verifică dacă scriptul compilat există în imaginea backendului.
3. Din directorul serverului Medusa compilat, rulează comanda dedicată cu ID-ul și fișierul aprobate.

   ```bash
   yarn medusa exec ./src/scripts/import-lrk-vlbl-pilot.js "<id-listare-LRK>" "/cale/manifest-vlbl-aprobat.json"
   ```

   Rezultatul include ID-ul Medusa, `status: "draft"`, `variants: 36`, `manifestSha256` și `outcome`. `created` indică un draft nou, iar `verified` confirmă un draft existent fără scrieri. Comanda verifică un singur export proaspăt, chiar pe datele folosite la salvare, și se oprește dacă listarea a fost retrasă sau dacă identitățile, codurile, versiunile ori alte câmpuri ale variantelor diferă. O asociere ambiguă, o coliziune sau un produs asociat în altă stare blochează importul. O editare concurentă în Medusa este verificată după încheierea tranzacției care a făcut-o. Dacă blocarea expiră, operațiunea se oprește.
4. Recitește produsul după ID în Medusa Admin și compară cele 36 de variante cu manifestul, inclusiv `metadata.lrk_catalog.variant_id`, `code` și `content_version`. Verifică starea `Draft`, unicitatea asocierii `external_id = lrk:listing:<id-listare-LRK>` și absența produsului din catalogul public. Păstrează draftul pentru verificare editorială. Dacă rezultatul comenzii este incert, verifică mai întâi starea efectivă în Medusa. O reluare cu același manifest verifică draftul identic fără să rescrie prețuri, imagini, descriere sau checkpointul general.

### Sincronizarea generală a catalogului

Exemplu de reconciliere manuală pentru o listare, din directorul backendului local.

```sh
yarn medusa exec ./src/scripts/sync-lrk-catalog.ts id "<id-listare-LRK>"
```

În imaginea Medusa compilată, folosește calea `./src/scripts/sync-lrk-catalog.js`. Dacă mai multe listări au același titlu, folosește argumentele `id <id-listare-LRK>`. Comanda întoarce ID-ul Medusa, starea și numărul variantelor. Repetarea păstrează ID-ul produsului. Modul cu titlu sau ID citește un singur produs din catalogul primit și nu retrage alte produse. Fără argumente, comanda reconciliază toate listările.

Produsele noi intră în `Draft`, cu variantele aprobate în LRK și gestiunea stocului dezactivată în Medusa. Prețurile, descrierea și fotografiile se completează în Medusa. La eliminarea unei listări din LRK, sincronizarea completă retrage produsul din magazin și îi păstrează conținutul. Dacă o listare reapare sau primește variante noi fără preț, verifică produsul în Medusa înainte de republicare.

`LRK_CATALOG_AUTO_SYNC=true` activează sincronizarea generală la fiecare cinci minute. Activeaz-o doar după aprobarea separată a sincronizării generale. Un răspuns `304` păstrează catalogul deja importat. Un răspuns invalid sau indisponibil oprește rularea, fără să interpreteze eroarea ca retragere a catalogului.
