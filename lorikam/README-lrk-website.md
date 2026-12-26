# Comenzi Website în Medusa

Catalogul sincronizat din LRK creează produse în draft. Publicarea rămâne manuală. Titlul, descrierea, imaginile și prețurile editate în Medusa se păstrează la sincronizare. Retragerea din LRK mută produsul la draft. Variantele LRK nu rezervă stoc în Medusa.

Checkout-ul verifică selecția și personalizarea aprobate de LRK, inclusiv versiunea de pe fiecare linie. Fluxul acceptă card Stripe în RON, cu sau fără cont. Medusa finalizează comanda după autorizare. Workerul persistă documentul și îl importă în LRK înainte să captureze plata. Confirmarea clientului pleacă după ce LRK primește starea `paid`. Stripe și LRK primesc aceeași cheie de idempotență la reluarea aceleiași operațiuni.

## Activare coordonată

1. Confirmă că LRK răspunde la `/website-integration/v1/capabilities` cu versiunea `2` și funcțiile `billing`, `invoice`, `refunds`. Configurația catalogului păstrează același URL și același Bearer doar pe backend.
2. Aplică migrarea Medusa și lasă `LRK_WEBSITE_CHECKOUT_ENABLED` și `LRK_WEBSITE_RECONCILE_ENABLED` dezactivate până la aprobarea activării. Verifică separat Stripe, cheia de semnare Medusa și configurația Resend. Folosește un mediu de test pentru prima probă cap-coadă.
3. Verifică în mediul de test prețurile incluzive sau exclusive de TVA și cota fiscală configurată în Medusa pentru produse și transport. Emiterea automată LRK cere ca TVA-ul recalculat la 21% și totalul în bani să coincidă cu documentul Medusa. O instalare care folosește seed-ul cu taxe zero are nevoie de configurarea fiscală înainte de activare. Divergențele rămân la verificare în Facturare.
4. Activează împreună `LRK_WEBSITE_CHECKOUT_ENABLED=true` pe Medusa și storefront. Comenzile aflate deja în checkout trebuie să aibă liniile și sesiunea Stripe create prin fluxul nou. Dacă au intrări vechi, checkout-ul cere actualizarea coșului.
5. Pentru a opri primirea comenzilor noi din fluxul LRK, setează `LRK_WEBSITE_CHECKOUT_ENABLED=false` și păstrează `LRK_WEBSITE_RECONCILE_ENABLED=true` pe ambele servicii. Astfel, procesarea comenzilor existente, monitorizarea Stripe, accesul la progres și PDF și protecția împotriva capturii manuale rămân active.

## Operare

- În Medusa Admin, **Incidente Website** afișează coșul sau comanda, etapa persistentă și motivul. După remediere, **Reia** restartează o comandă pusă în așteptare din aceeași etapă, cu același document și aceleași referințe. Un refuz definitiv rămâne închis. Dacă Stripe a capturat deja, verifică suma și stările din Medusa și LRK înainte de orice corecție manuală.
- Pe pagina unei comenzi de invitat, acțiunea **Revocă linkul** dezactivează linkul de progres. Linkurile expiră după 30 de zile. Clienții autentificați își văd progresul și factura doar pe propriile comenzi.
- Comenzile în lucru au capacitate rezervată față de monitorizare. Monitorizarea verifică refundurile și când confirmarea prin email nu a putut fi trimisă. Când nu mai poate deduplica în siguranță o retrimitere, workerul păstrează incidentul pentru a verifica livrarea în Resend. Nu retransmite din panoul de plată.
- Un refund total făcut într-un singur pas și refundurile parțiale sunt evenimente distincte. Anularea operațională poate preceda rambursarea. Incidentele semnalează unde stările celor două sisteme necesită verificare.

Probe locale: `yarn test:unit`, `yarn test:integration:http` cu PostgreSQL izolat, `yarn build` și buildul storefrontului. Testul HTTP `lrk-website-checkout.spec.ts` folosește Store API și medii Stripe/LRK simulate.
