# Website Lorikam · Ajustări checkout și progres

Bază `6d4bcdcbe446af22af7a5a531e24c3b295a85c0b`, ramură `main`, copia `lorikam-website-roadmap`.

Telefonul de contact este obligatoriu la salvarea adresei și înainte de crearea sesiunii de plată și de finalizare. Formatele acceptate includ numere cu prefixele `+` și `00`, plus numerele românești cu prefix național. Un coș vechi fără telefon revine la pasul Adresă. Validarea și payloadul LRK folosesc telefonul de contact inclusiv la ridicare cu facturare separată.

Backendul identifică metoda după codul opțiunii și persistă clasificarea în metoda din coș, preluată pe comandă. Ridicarea folosește Str. George Pop de Băsești 41, SAD 1, Timișoara, Timiș, luni–vineri 08:30–11:30, cu Waze și Google Maps. `LORIKAM_PICKUP_ADDRESS` și `LORIKAM_PICKUP_HOURS` pot suprascrie valorile implicite în Medusa și storefront. Comenzile istorice fără marcaj folosesc denumirea «Ridicare personală», dacă este disponibilă.

Cadrul comun al emailurilor preia headerul închis, marginile laterale și footerul cu accent galben din șabloanele B2B. Textele configurabile rămân editabile. La ridicare, confirmarea afișează sediul și hărțile, iar mesajele de expediere și livrare ale curierului sunt omise. Confirmările LRK folosesc linkul privat guest revocabil sau pagina de detalii din cont. Pentru invitați, fragmentul dispare din bara de adrese după citire. Accesul rămâne disponibil la reîncărcarea în aceeași filă cât timp tokenul este valid și browserul permite stocarea pe filă.

## Contract pentru mesajele pe etape

LRK furnizează evenimente v1 autentificate, cu `eventId`, `externalId`, `sequence`, `stage`, `occurredAt`, `handoffMethod` și `dueDate` opțional. Medusa salvează evenimentele și cursorul în aceeași tranzacție, cu unicitate după `eventId`. Expedierea are stare persistentă separată, ordonare și idempotență la furnizor. Verificarea înaintea expedierii prioritizează anularea și exclude stadiile depășite, sărite, confirmarea inițială și factura. Activarea are prag explicit și începe fără istoric. Acest lot documentează consumul și trimiterea, care rămân pentru implementarea ulterioară coordonată.

## Verificări

- Medusa build și Next build au trecut. Verificarea TypeScript a storefrontului a trecut separat.
- Jest Medusa unit a trecut 32/32. Acoperă formatele telefonului, ridicarea cu facturare separată și HTML-ul confirmărilor guest și cont.
- Testele HTTP Medusa au trecut 2/2 în Linux pe PostgreSQL 16 izolat, cu Stripe și LRK simulate. Au verificat refuzul înainte de inițiere pentru telefon lipsă sau invalid, cazul real `pickup/shipping`, clasificarea persistentă stabilită de server, telefonul din payload-ul LRK și absența adresei de curier la ridicare.
- Smoke-ul storefrontului cu Medusa simulat a verificat revenirea unui coș vechi fără telefon la pasul Adresă, sumarul de ridicare, programul și hărțile, precum și selecția Cargus. În Chrome mobil au trecut progresul guest și cel din cont. Proba guest verifică schimbarea linkului în aceeași filă, stările, anularea, eliminarea fragmentului și încadrarea pe ecran. Proba din cont verifică progresul, stările «Pregătită pentru ridicare» și «Predare înregistrată», precum și afișarea sediului lângă detaliile comenzii.

Testele au folosit date sintetice. Recepția și expedierea emailurilor pe stadii în Medusa necesită implementare și probe coordonate separat după acordul pe bridge.
