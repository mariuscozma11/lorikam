# Emailuri Website pe etape LRK

Baza incrementului este arborele Website `64f4c1ede7ee8d964eae43027c7d1534cb25ddf0`. LRK Management furnizează evenimentele v1 și rămâne sursa stadiului curent. Lotul modifică numai copia Medusa izolată.

## Recepție și trimitere

- Jobul minut cu minut citește maximum cinci pagini autentificate de câte 50 de evenimente. Verifică versiunea, secvențele, cursorul și datele. Blochează rândul cursorului în PostgreSQL și persistă pagina în aceeași tranzacție. O reluare concurentă cu un cursor vechi poate citi din nou, fără să aplice pagina a doua oară. O secvență sau identitate contradictorie oprește recepția fără avansarea cursorului.
- Lucrătorii revendică rândurile cu lease și blocaj PostgreSQL. O anulare în așteptare are prioritate. Un singur mesaj pentru aceeași comandă poate fi în zbor. Medusa verifică stadiul și metoda de predare prin `/progress` imediat înainte de cererea către furnizor. Un răspuns întârziat poate ajunge după o tranziție produsă în timpul cererii către Resend.
- Pentru o comandă LRK eligibilă, confirmarea și factura au în continuare fluxurile lor. Stadiile obișnuite așteaptă confirmarea. Anularea confirmată de LRK nu așteaptă confirmarea de plasare. Notificarea nativă de expediere cu AWB rămâne distinctă de etapa LRK „gata de livrare”. Anularea și finalizarea comenzilor eligibile sunt comunicate prin fluxul LRK. Notificările native de anulare și livrare rămân pentru celelalte comenzi.
- Cererile către Resend folosesc exact `eventId` ca cheie de idempotență. Prima încercare și amprenta cererii sunt persistate înainte de trimitere. Dacă se schimbă destinatarul eligibil, grantul, conținutul sau setările înainte de o reluare incertă, fluxul consemnează incidentul. După 23 de ore de la prima încercare se oprește orice reluare automată. Resend păstrează cheile 24 de ore. Furnizorul trebuie să confirme cu un ID. Jurnalul emite numai coduri fixe și ID-ul evenimentului.
- Linkul din cont duce la detaliile comenzii. Linkul guest folosește grantul existent în fragment. La expirare sau revocare, un mesaj care încă nu a avut nicio încercare poate fi trimis fără link. Trimiterea nu emite un grant nou. Șablonul pentru ridicare conține adresa, programul, Waze și Google Maps din aceeași configurare ca Website-ul.
- Layoutul comun include cele șapte PNG originale din `app/invoice-assets3410/reset-*413.png` din LRK, cu aceleași dimensiuni ca în `password-reset-mail413.js`. Sunt resurse CID incluse în email, compilate din JSON. Previzualizarea Medusa le încarcă din același bundle local. Footerul folosește telefonul, WhatsApp, adresa de contact configurabilă, website-ul, Facebook, Instagram și TikTok. Câmpurile editabile existente rămân în Admin.

## Metoda de predare și pragul UTC

La selecția metodei, Medusa recalculează clasificarea din opțiunea citită de la server și înlocuiește câmpurile de clasificare primite de la client. Semnătura folosește cheia serverului și leagă metoda de coș și opțiune. Procesarea comenzii LRK și ambele emailuri citesc aceeași clasificare verificată fără să recitească opțiunea curentă. Pentru comenzile vechi cu marcaj absent sau nevalid se consultă opțiunea actuală. Dacă a dispărut, se folosesc denumirile cunoscute salvate de Medusa, „Ridicare personală” și „Cargus”. O opțiune dispărută cu metodă necunoscută produce incident în procesarea LRK. Rotația cheii JWT invalidează semnăturile anterioare și activează aceeași cale pentru date vechi.

Activarea și recepția acceptă date calendaristice valide în UTC, cu ore 00–23 și minute și secunde 00–59. Testele resping date normalizate de Date.parse, ora 24:00 și formatul cu offset. Proba de ridicare verifică payload-ul LRK și emailul după schimbarea ori retragerea opțiunii, fallback-ul pentru coșuri vechi, modificarea marcajului și copierea lui de pe alt coș sau altă opțiune.

## Coordonarea activării

Aplicați migrarea Medusa și verificați endpointul LRK v1 înainte de activare. Configurați în ambele sisteme același prag UTC viitor. În LRK folosiți `LRK_WEBSITE_STAGE_EVENTS_ENABLED=1` și `LRK_WEBSITE_STAGE_EVENTS_START_AT`. În Medusa folosiți `LRK_WEBSITE_STAGE_EMAIL_ENABLED=true` și `LRK_WEBSITE_STAGE_EMAIL_START_AT`. Medusa este implicit oprită și folosește `LRK_MANAGEMENT_URL`, `LRK_WEBSITE_INTEGRATION_TOKEN`, `RESEND_API_KEY`, setările de expeditor și `STOREFRONT_URL` ca origine HTTPS. Înainte de tranziție verificați confirmările existente cu rezultat incert, deoarece schimbarea șablonului poate modifica cererea lor către furnizor.

Comenzile cu checkout creat înainte de prag păstrează traseul vechi, inclusiv comenzile aflate în zbor la prag. LRK exclude comenzile importate înainte de prag. O schimbare ulterioară a originii sau a pragului oprește jobul când există cursor persistent. Păstrați cursorul și rândurile outbox la rollback operațional. Pentru o pauză sau o restaurare a registrului LRK, coordonați separat starea cursorului și responsabilitatea notificărilor native. O confirmare incertă se verifică la furnizor înainte de orice retrimitere manuală.

Operațiunile de audit ale cozii pot folosi coloanele `event_id`, `sequence`, `state`, `reason`, `attempts`, `first_send_at` și `provider_id` din `lrk_website_stage_mail`. Rândurile nu includ corpul mesajului, destinatarul sau URL-ul privat.

## Probe

Din `lorikam`, comanda Windows pentru testele unitare este:

```powershell
$env:TEST_TYPE='unit'
node node_modules/jest/bin/jest.js --runInBand --silent --runTestsByPath src/integrations/lrk-website/__tests__/handoff.unit.spec.ts src/integrations/lrk-website/__tests__/stage-email.unit.spec.ts src/integrations/lrk-website/__tests__/roadmap.unit.spec.ts
```

Au trecut 41 de teste, inclusiv contractul, activarea implicit oprită, clasificarea predării, pragul UTC, linkurile private, atașamentele și HTML pentru toate șabloanele existente. Buildul anterior corecțiilor a trecut dashboardul și a semnalat două nepotriviri de tip pe backend, corectate în candidat. Buildul final și proba PostgreSQL sunt suspendate pe durata anduranței LRK v4.6.9. Comanda de verificare a buildului după eliberarea mediului este `node node_modules/@medusajs/cli/cli.js build`.

Pentru proba PostgreSQL, folosiți o bază nouă de test numită `lrk_stage_synthetic` pe PostgreSQL 16 izolat, port mapat numai pe `127.0.0.1` și credențiale sintetice. Fișierul aplică cele două migrări Website într-o bază goală, folosește transporturi simulate pentru LRK și Resend și verifică primirea concurentă, rollback, recuperarea lease-ului, prioritatea anulării, reluările, expirarea și revocarea grantului.

```powershell
$env:LRK_STAGE_TEST_DB='postgresql://test:test@127.0.0.1:PORT/lrk_stage_synthetic'
$env:TEST_TYPE='integration:http'
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath integration-tests/http/lrk-stage-email.spec.ts
```
