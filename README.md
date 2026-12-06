# SourceStamp for Squarespace

See where every form lead came from. SourceStamp adds the visitor's ad,
campaign, referring site and landing page to native Squarespace form
submissions, through the form's own Hidden fields. It works with on-page and
pop-up Form Blocks and needs no backend.

**This is commercial software by AB Studio, not open source.** The code is
hosted here so it can be served from a CDN. Using it on a site requires a
licence (see [LICENSE](LICENSE)). Buy a licence, which includes the setup
guide: **[gumroad.com/l/alfmho](https://gumroad.com/l/alfmho)**

Support and licensing questions: **contact@abstudio.io**

## Install (licensed users)

Paste into **Settings > Developer Tools > Code Injection > Header**:

```html
<script src="https://cdn.jsdelivr.net/gh/annamatveev/sourcestamp@1/sourcestamp.js"></script>
```

Then add Hidden fields to your form with labels such as `Source`, `Medium`,
`Campaign` and `Landing`. Fields already labelled `utm_source`, `utm_medium`,
`utm_campaign`, `utm_term` or `utm_content` work too. The setup guide lists
all supported labels and settings.

`@1` always serves the latest 1.x version, so fixes arrive automatically. To
pin an exact version instead, use e.g. `@1.0.0`; you can then also add a
Subresource Integrity hash.

## Versions

- 1.1.0: also fills Hidden fields labelled utm_source, utm_medium,
  utm_campaign, utm_term and utm_content.
- 1.0.0: first release.
