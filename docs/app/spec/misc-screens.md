# Miscellaneous screens: contact, donations, terms, daily bulletin, support

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

The smaller content/utility screens. Each is a pushed page with the shared
top bar; none has special navigation behavior beyond the standard contract.

## 1. Contact (יצירת קשר)

Evidence: [`Pages/ContactPage.xaml`](../../../app/BibleOnSite/Pages/ContactPage.xaml).

Static content page offering three channels, each opening an external app
through the platform launcher:

| Channel | Copy | Target |
| --- | --- | --- |
| WhatsApp | `דברו איתנו בווטסאפ` / `מה המספר?` / `לחצו כאן` | WhatsApp chat deep link |
| Telegram | `אפשר לפנות בטלגרם?` / `כן` / `@BibleOnSite` | the Telegram channel |
| Email | `tanah.site@gmail.com` | `mailto:` compose |

Launcher failures degrade gracefully (the platform shows its own no-app
handling); there is no in-app fallback form — contact is deliberately
channeled to public platforms.

## 2. Donations (תרומות)

Evidence: `Pages/DonationsPage.xaml`.

Static appeal page. Normative copy themes: development/maintenance cost,
**no ads**, income is dedicated to the project, and the option to dedicate
learning for occasions (לעילוי נשמה, רפואה, זיווג…). The single action is
`צור קשר`, navigating to contact — `למתן תרומה` is the plain-text
completion of the same sentence, not a separate target — plus the
`תודה רבה על תמיכתכם!` closer. Donations are arranged through contact on
every surface: no external donation target exists anywhere in the product
ecosystem, and the website's `/donation` route scrolls to contact by the
same design.

## 3. Terms of service (תנאי שימוש)

Evidence: `Pages/TosPage.xaml`.

Static sections: תנאי שימוש + מדיניות פרטיות. The privacy copy is
contractual in substance because store review consistency depends on it:

- No registration or user accounts; usage may still emit technical data
  (IP, device details, measurement ids); absence of an account does not
  make all data anonymous; **advertising-id collection and ad
  personalization are disabled in the app**.
- External analytics: Google Analytics (website) + Firebase Analytics
  (app) + Ahrefs (website, cookieless measurement); maps may load
  Mapbox/OpenStreetMap content (biblical places; device location is not
  collected).
- Non-profit, no ads; learning preferences are stored on-device.
- AWS infrastructure in the Israel region; external providers may process
  data outside Israel.
- Link-out to the full privacy policy (website).

A reimplementation must keep the in-app summary consistent with actual
behavior and the store privacy answers.

## 4. Daily bulletin (עלון יומי)

Evidence: `Pages/DailyBulletinPage.xaml`,
[`Models/BulletinJoinCard.cs`](../../../app/BibleOnSite/Models/BulletinJoinCard.cs)
(#2806, #2942).

- Heading `עלון יומי`, strapline `קבלו את הלימוד היומי ישירות אליכם`.
- Three **join cards** — telegram / whatsapp / email — each with channel
  branding (icon, brand color), Hebrew copy, join button, and a failure
  message shown when the external app cannot open.
- **Join targets are the website's first-party stable routes** —
  `/bulletin/telegram/join`, `/bulletin/whatsapp/join` (307 to the current
  admin-managed destination) and `/bulletin/email/join` (the shared public
  signup page). A destination/invitation change in admin reaches installed
  app versions **without an app release**. Never rotating provider
  invitations, private test destinations, or API keys.
- Join-button automation ids derive from the channel key
  (`BulletinJoin{Key}`).

## 5. Support preferences (תמיכה)

Evidence: `Pages/SupportPreferencesPage.xaml`.

- **Accessibility statement** entry — opens the website-hosted statement
  ([text-display.md](text-display.md) §5).
- **Diagnostics** section: `אם משהו לא עובד כצפוי, ייצאו את הלוגים ושלחו
  אותם לצוות התמיכה.` with the `ייצוא לוגים לתמיכה` action — exports the
  app's diagnostic log (the debug/console log buffer plus service
  diagnostics such as perushim validation status) to a shareable file.
  Exact log content is implementation detail; the contract is a
  user-initiated export that a support team can act on.

## 6. Common behavior

- All five screens use the shared top bar with standard Back behavior.
- All external links open through the platform launcher/browser — none
  render in an in-app web view.
- All content is static/bundled except the bulletin join indirection
  (server-side redirects) — the screens work offline except for actually
  opening external targets.

## Acceptance criteria

- AC-1: Every contact channel invokes the correct external app or browser
  target.
- AC-2: The donation appeal renders fully offline; the donate action
  navigates to contact inside the app.
- AC-3: Bulletin join buttons hit the first-party `/bulletin/{channel}/join`
  routes — never a hardcoded invite.
- AC-4: The privacy copy claims match actual behavior (no ads, no ad-id,
  on-device preferences).
- AC-5: Log export produces a shareable artifact without crashing on any
  platform.

## Test mapping

- Unit: `BulletinJoinCards` route/brand tests.
- E2e: tile-to-screen navigation coverage in the mobile suites.

## Gaps

- The full legal text of the terms is content, versioned in the XAML — not
  transcribed here beyond the privacy substance.
- Log export file format/contents are diagnostic implementation detail.
