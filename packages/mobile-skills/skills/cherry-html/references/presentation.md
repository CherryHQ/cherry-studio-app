# HTML presentations

Use this format for an explicitly requested web deck. For a native editable PowerPoint file use the Office tools. Plan one claim and its evidence per page. Vary visual rhythm with a cover, examples, comparisons and decisions as the story warrants. Keep every page in the document in reading order with the outermost data-slide attribute. Reserve the slide class for actual slides. Keep the full content present before any tap.

## Example · vertical reading on phones and 16:9 at the capture width

```html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Workshop review</title>
<style>
*{box-sizing:border-box}
html{scroll-snap-type:y proximity}
body{margin:0;font:1.1rem/1.5 system-ui}
section{scroll-snap-align:start;display:grid;align-content:center;gap:1rem;padding:7vw;min-height:100svh;background:#142f32;color:#fbf9ee}
section+section{background:#fbf9ee;color:#142f32}
h1,h2,p{margin:0;max-width:24em}
h1,h2{font-size:clamp(2rem,5vw,4rem);line-height:1.1}
a{color:inherit;display:inline-block;padding:.8rem 0}
@media(min-width:60rem){section{min-height:0;aspect-ratio:16/9;width:100%;font-size:2rem}}
</style></head>
<body>
<section data-slide id="result"><p>WORKSHOP · Q2</p><h1>June closed 14 more repairs than April</h1>
<p>35 in April, 41 in May and 49 in June. Confirmed work only.</p><a href="#next">Next ↓</a></section>
<section data-slide id="next"><p>DECISION</p><h2>Check incoming work before adjusting staffing</h2>
<p>Completed repairs alone cannot establish a change in backlog.</p><a href="#result">Back to results ↑</a></section>
</body></html>
```

The share panel captures a fresh copy at 1280 CSS pixels wide. Aim at 1280 × 720 per slide there. Split dense content at meaning boundaries. Avoid clipping, fixed overlays, nested scrolling, hidden-by-default content and slides that require animation to become visible. Exported PPT slides are images.
