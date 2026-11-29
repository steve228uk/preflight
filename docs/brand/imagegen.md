# Preflight identity

The approved offset mark uses two rounded planes. The front plane rises from the lower left and folds over the upper-right plane. Iris Fold is the macOS app icon, with a lavender front plane and a violet rear plane. The web icon uses a graphite tile and silver planes. The flat mark preserves the open seam shown in the approved monochrome reference.

## Artwork

| File | Use |
| --- | --- |
| [Approved source board](offset-approved-source.png) | Original generated reference for both silhouettes |
| [Iris Fold Icon Composer document](icon-composer/Preflight%20-%20Iris%20Fold.icon) and [Light preview](icon-composer/Preflight%20-%20Iris%20Fold.png) | macOS app icon with editable lavender and violet layers, a white Light background, and a deep indigo Dark background |
| [Material icon](../../packages/web/public/brand/preflight-icon.svg) | Editable SVG used by the app and modern browser tabs |
| [Monochrome mark](../../packages/web/public/brand/preflight-mark.svg) | Two editable paths filled with `currentColor` for inline use |
| [Icon PNG](../../packages/web/public/brand/preflight-icon.png) and [mark PNG](../../packages/web/public/brand/preflight-mark.png) | 256 px raster exports with transparency |
| [Browser fallback](../../packages/web/public/brand/favicon-32.png) and [Apple touch icon](../../packages/web/public/brand/apple-touch-icon.png) | 32 px transparent tile and 180 px opaque tile respectively |

The source board was generated on 17 November 2026. Its original filename was `exec-4874737c-999c-4501-b681-de376b99b1be.png` and its SHA-256 is `050eafc9cd2d3051bf7dba11def058eab4ad1c6ed0ef270083624bc83c74916b`. The production vectors trace the material and flat examples separately to retain their different seam and corner details. Each plane has a solid neutral fill. The seam highlight tapers at both ends. All shipped raster sizes derive from those SVGs.

## Archived flight/check concept

Generated with the built-in imagegen tool on 17 November 2026. The selected mark combines a folded review page, an approval check in negative space, and an upward lift. The interface uses this mark with Lucide line icons; the generated logo is not used as a replacement for control icons.

The original is `preflight-mark-source.png` beside this document. The original application used a transparent 256-pixel export.

### Selected generation prompt

```text
Use case: logo-brand
Asset type: production app symbol for Preflight, a developer's code-review desk; sidebar, favicon and small app identity.
Primary request: create one distinctive, beautifully balanced geometric logo that suggests a folded page lifting into flight and a subtle approval check through negative space. A single compact symbol, not a wordmark. Serious, calm, confident software identity with the optical precision suited to Linear, Codex and GitHub interfaces, without imitating their existing logos.
Style/medium: flat vector-like silhouette with crisp solid edges, strong simple geometry, gently softened corners. No fine lines; must read at 24 pixels.
Composition/framing: one centered mark filling about 82 percent of a square canvas with even generous optical margins. No presentation board, no variants.
Color palette: single solid periwinkle violet #7C79EE. Genuine transparent background.
Text: none.
Constraints: no letters, no enclosing tile, no gradients, no 3D, no shadows, no glow, no airplane clip-art, no stars, no extra decoration or watermark. Preserve transparent alpha.
```

The full-resolution violet tile original is `preflight-icon-source.png`. It was used in the earlier interface. Two alternate logo treatments were explored but not adopted. The selected symbol has a more distinctive flight silhouette than the conventional checked-document alternative.

### Final app-icon refinement prompt

```text
Use case: logo-brand
Edit target: the attached Preflight symbol.
Create the final app-icon version of this EXACT distinctive silhouette. Preserve its asymmetrical flight shape: the broad curved left shoulder, the projecting upper-right wing, and the check-shaped cutout. Do NOT replace it with a conventional document icon. Keep every contour and negative-space relationship recognizable.
Change only the treatment: make the symbol pure flat white and place it on a completely opaque, uniform periwinkle-violet #7069D9 square background. Fill all transparent pixels with this same violet, including the check-shaped cutout. Remove all stray flecks and noise, leaving smooth clean geometric edges.
Centered with roughly 15 percent optical margins. Two flat colors only. No texture, gradients, shading, glow, borders, text or presentation mockup. No rounded-square outer tile drawn inside the image; the whole canvas is violet. Must be legible at 24 pixels.
```

### UI concept direction

Three screenshot-grounded imagegen concepts compared a quiet dark workspace, light code-first clarity, and a more prominent conversation treatment. The implemented refinement combines neutral surfaces from the quiet workspace with clearer typography and selected-file markers from the light concept. The live React app remains the delivered interface; generated mockups are design references only.
