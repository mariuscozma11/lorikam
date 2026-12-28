# Lorikam — Plan de livrare

_Ultima actualizare: 2026-06-10_

Cuprins:
1. [Ce trebuie testat și adăugat](#1-ce-trebuie-testat-și-adăugat)
2. [CI/CD simplu cu open source](#2-cicd-simplu-cu-open-source)
3. [Unde hostăm — raport calitate/preț](#3-unde-hostăm--raport-calitatepreț)
4. [Plan de testare manuală](#4-plan-de-testare-manuală)

---

## 1. Ce trebuie testat și adăugat

### De adăugat înainte de lansare (blocant)
- [x] **Emailuri tranzacționale** — provider Resend implementat (`lorikam/src/modules/resend-notification`) + subscriber `order.placed` (email confirmare comandă, șablon HTML RO). Rămâne: setezi `RESEND_API_KEY` + `RESEND_FROM` (domeniu verificat) în prod. Fără cheie, dev folosește providerul local (consolă). _Opțional de adăugat: email resetare parolă, expediere._
- [ ] **Stripe live** — `STRIPE_API_KEY` (live) + `STRIPE_WEBHOOK_SECRET` în prod.
- [ ] **Stocare fișiere prod** — dacă rulezi pe >1 instanță, `@medusajs/file-s3` cu Cloudflare R2. Pe o singură mașină cu volum persistent, e ok și local.
- [ ] **Secrete prod** — `JWT_SECRET`, `COOKIE_SECRET` (`openssl rand -base64 48`).
- [ ] **CORS prod** — domeniile reale în `STORE_CORS` / `ADMIN_CORS` / `AUTH_CORS`.
- [x] **Banner consimțământ cookie-uri** (GDPR) — implementat, text + on/off editabile din admin (`Setări site`); consimțământ salvat în localStorage.
- [x] **Date firmă + social editabile din admin** — pagină admin nouă `Setări site` (CUI, nr. reg., adresă, email, telefon, Facebook/Instagram); footer le citește; linkuri ANPC SAL/SOL adăugate.
- [ ] **Conținut real de completat de client** — paginile legale (`Documente`), valorile din `Setări site` și grafica din `Imagini site`. (Câmpurile/uneltele există; rămâne introducerea datelor reale.)

### De adăugat (important, nu blocant)
- [x] **SEO**: `sitemap.xml` (dinamic: produse/categorii/colecții/echipe), `robots.txt`, meta title/description per pagină (template `%s | Lorikam`, titlu/descriere implicite editabile din `Setări site`), date structurate Product schema.org (JSON-LD) pe pagina de produs.
- [x] **Analytics**: GA4 + Meta Pixel — ID-uri editabile din admin (`Setări site`), se încarcă **doar după consimțământ cookie** (GDPR).
- [x] ~~Monitorizare erori (Sentry)~~ — **nu se face** (decizie: nu e necesar pentru acest proiect).
- [ ] **ReCAPTCHA / rate-limit** pe login și formulare — cel mai simplu prin **Cloudflare** în față (infra, nu cod).

### Curățenie cod
- [x] Erori TS preexistente rezolvate — `npx tsc --noEmit` e verde pe storefront (13 erori: filters, cart/order item, checkout shipping/form, fan-shop templates, country-select, product-display).
- [x] Șters componenta moartă `home/components/featured-products`.

### Teste automate de adăugat (vezi §2 pentru rulare în CI)
- [ ] **Unit** (Vitest/Jest): `lib/util/filters.ts`, helpers preț, `extractProductOptions`.
- [ ] **Integration** (Medusa test-utils): rute custom — `/admin/products/full-create`, `/store/teams`, `/store/content-pages/:slug`, `/store/site-settings`.
- [ ] **E2E** (Playwright): flux complet `/ro` — browse → produs → coș → checkout (Stripe test).

---

## 2. CI/CD simplu cu open source

**Scule:** GitHub Actions (gratuit) + Docker + Railway (backend + storefront, infrastructure-as-code).

### Pipeline propus
- **La PR / push**: lint + typecheck + build (ambele proiecte). Blochează merge dacă pică.
- **La push pe `main`**: deploy automat — Railway rebuildează serviciul al cărui director s-a schimbat (backend și/sau storefront).

### `.github/workflows/ci.yml` — **implementat** ✅
Fișierul real e în repo (`.github/workflows/ci.yml`). Două joburi:
- **backend**: `yarn install --immutable` + `yarn build` (medusa build = typecheck + compilează; nu cere DB).
- **storefront**: `yarn install --immutable` + `npx tsc --noEmit` (typecheck, acum verde).

Detalii: Yarn 4 prin `corepack enable`; `concurrency` anulează rulările suprascrise.

> **De ce nu `next build` în CI:** storefront-ul prerenderază pagini (categorii, produse) prin `generateStaticParams`, care cer date dintr-un backend Medusa live. Fără backend + date, build-ul pică la fetch. `yarn build` complet pe storefront se rulează în pasul de deploy, contra backendului real.

### Deploy — **implementat** ✅
Backend-ul e descris în `.railway/railway.ts` (Railway infrastructure-as-code):
Postgres, Redis, volum pentru imagini, serviciul `backend`, migrații ca pas
`preDeploy`. Totul se aplică din terminal (`npm run plan` / `npm run deploy`),
iar push-ul pe `main` declanșează rebuild automat. Pașii compleți: `DEPLOY.md`.

---

## 3. Unde hostăm — raport calitate/preț

### Decis: totul pe Railway (contul clientului)
| Componentă | Soluție | Cost/lună |
|-----------|---------|-----------|
| Backend Medusa | **Railway** (Docker, regiune `europe-west4-drams3a`) | ~$5–15 după uz |
| Postgres | **Railway** (plugin, în același proiect) | incl. în uz |
| Redis | **Railway** (plugin) | incl. în uz |
| Storefront | **Railway** (Docker, același proiect și aceeași regiune) — mutat de pe Vercel în dec. 2026 | ~$5–10 după uz |
| Fișiere | volum Railway montat la `/app/static` | incl. |
| Email | **Resend** (3k/lună gratuit) | €0 |
| **Total** | | **~$10–25/lună** (estimat) |

De ce Railway și nu VPS + Coolify (~€5/lună, varianta evaluată anterior): zero
mentenanță de server (fără patching, fără Let's Encrypt de administrat), iar
întreaga infrastructură e versionată în repo ca `.railway/railway.ts` — se
recreează dintr-o comandă. Diferența de cost e mică față de timpul de operare.

> Facturarea e pe consum, nu pe instanță fixă. Verifică periodic în dashboard.

### Ce rămâne manual
- **Backups Postgres:** se activează din dashboard-ul Railway (nu e exprimabil în IaC).
- **Domeniu custom:** adăugat din CLI, nu din IaC (Railway refuză înregistrarea de domenii din `config apply`).
- **Fișiere la scară:** volumul e legat de un singur serviciu. La >1 replică, trecere pe `@medusajs/file-s3` (R2/S3).

---

## 4. Plan de testare manuală

Testează pe `/ro`. Marchează ✅/❌.

### Storefront — public
- [ ] **Home**: hero + CTA, highlights, promo cards (Lorikam/Fan Shop), produse noi, about teaser, footer.
- [ ] **Limbă/monedă**: tot textul în RO, prețuri în RON.
- [ ] **Navigare**: logo → home, meniu shop, iconițe cont + coș, badge roșu coș.
- [ ] **Breadcrumbs**: apar pe shop, produs, colecție, categorie, Lorikam, Fan Shop, echipă, legal, about (NU pe home).
- [ ] **Magazin** (`/store`): grid produse, filtre (culoare, croi, mărime, preț), sortare. „Default" NU apare ca filtru.
- [ ] **Produs**: galerie imagini, selector Croi → Mărime → Culoare (cascadă, indisponibile cu X roșu), preț, personalizare (nume/număr), adaugă în coș, descriere markdown.
- [ ] **Fan Shop**: banner, listă echipe, pagină echipă cu branding (culori/logo/banner), produse echipă.
- [ ] **Lorikam Shop**: banner, produse fără echipă.
- [ ] **Coș**: adaugă/șterge, cantități, sumar, reducere colaborator (dacă e cazul).
- [ ] **Checkout**: adresă, livrare, plată Stripe (test card `4242…`), plasare comandă, pagină confirmare.
- [ ] **Cont**: register, login, profil, adrese, istoric comenzi.
- [ ] **Pagini**: About (hero, story, stats animate, CTA), Termeni, Confidențialitate, Cookie-uri, Retururi.
- [ ] **Mobil**: hamburger, layout responsive, bannere full.

### Admin — `/app`
- [ ] **Login** cu adminul.
- [ ] **Produse** (hub): listă + căutare; **Adaugă produs** → nume, status, echipă, preț, croiuri+mărimi, culori, imagini cu tag culoare, descriere, personalizare (chip-uri predefinite) → creare → imaginile apar pe culorile corecte.
- [ ] **Editor produs**: detalii, echipă, constructor variante, culori, imagini (upload + asociere), stoc, descriere, personalizare, **șterge produs**.
- [ ] **Croiuri** + **Presetări mărimi**: CRUD, relația croi→preset.
- [ ] **Culori**: CRUD, generare variante automată.
- [ ] **Documente**: editează T&C etc. în markdown → se văd pe storefront.
- [ ] **Imagini site**: încarcă logo/hero/bannere/about/OG → se schimbă pe storefront.
- [ ] **Echipe**: CRUD, logo/banner, link produse.
- [ ] **Stoc**: setează cantități per variantă/locație → se reflectă pe storefront (în stoc / epuizat).
- [ ] **Reduceri client** + **Setări livrare**.

### Verificări finale pre-lansare
- [ ] Email confirmare comandă ajunge.
- [ ] Webhook Stripe confirmă plata (status comandă).
- [x] TVA 21% RO aplicat corect — `setup-tax.ts` creează regiunea fiscală RO + cota implicită de 21% și marchează prețurile ca **cu TVA inclus** (120 RON rămâne 120 RON, din care 20,83 TVA). Înainte nu exista nicio cotă fiscală, deci toate comenzile aveau `tax_total = 0`.
- [ ] Domeniu + SSL pe ambele aplicații.
- [ ] Parola de protecție storefront scoasă (dacă a fost).
