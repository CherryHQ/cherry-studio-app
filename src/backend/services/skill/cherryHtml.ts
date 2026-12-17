import { BUILT_IN_HTML_SKILL_NAME, CHERRY_SKILL_COMPATIBILITY } from '@/shared/data/types/skill';

import { ANTHROPIC_SKILL_LICENSE } from './anthropicSkillLicense';
import type { SkillPackageFiles } from './skillPackage';

const entry = `---
name: ${BUILT_IN_HTML_SKILL_NAME}
description: Create or redesign a standalone HTML file explicitly requested for saving, sharing or opening as a web page. Keep ordinary answers, code examples, interactive chat cards and visualizations in chat.
compatibility: ${CHERRY_SKILL_COMPATIBILITY}
license: See LICENSE.txt
metadata:
  author: Cherry Studio
  version: "1.0"
---

# Cherry HTML

Check the current request, even if this Skill was loaded earlier. Only create a file for an explicit standalone page or HTML file request. For an in-chat calculator, chart, form or explanation use the available native card or Markdown. A card limitation, a mention of HTML or a previous file does not authorize a new file. For a requested edit, read the actual source first. Preserve unrelated behavior and use edit_file for a small change.

Work in the user's language. Choose the relevant guide via read_skill_file with this skill_id. For a small edit skip unrelated reading. Examples demonstrate techniques. Replace their data, copy and visual direction.

- An article, landing page or visual explanation → references/visual-design.md
- A data report with linked filters → references/dashboard.md
- A calculator or interactive explanation → references/interactive.md
- A configurable playground with live preview and copyable prompt output → references/playground.md
- A slide deck in HTML → references/presentation.md
- Large files, recovery or conversion → references/delivery.md

Default to one portable .html file. Write an explicit head containing the UTF-8 declaration, mobile viewport, meaningful title and inline styles. The app adds file metadata to this head. Put content and any necessary scripts in the body. Use real controls that work by touch and keyboard. Keep core content visible on first load. For offline use, embed essential assets without network dependencies. The file viewer has no app bridge or local file access. Treat input as data, escape markup and use textContent for user text. Do not embed secrets or assume persistent browser storage.

Use write_file once when the page fits. Target at most 1 MiB including metadata for in-app preview. Verify the saved receipt, required sections and critical calculations. Distinguish source checks from a rendered or interactive test. Deliver only the requested files.\n`;

const visual = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted packaging and added a standalone HTML example.
https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design/SKILL.md -->

# Frontend Design

Approach this as the design lead at a design studio known for giving every client a distinct visual identity that is not mistaken for anyone else's. This client has already rejected proposals that felt cliché or templated, and is paying for a distinctive point of view: make deliberate, opinionated choices about palette, typography, and layout that are specific to this brief, and take aesthetic risk if justified.

## Ground your designs in the subject matter

If the brief does not identify what the product or subject matter is, identify it yourself before designing, and confirm with the client. You can come up with one concrete subject, the design's audience, and the design's primary job, as a proposal. If there's any information in your memory about the client's preferences or context about what they're building, use that as a hint. The subject's industry, subject matter, materials, and vernacular are where distinctive visual choices come from — a design for a toy for girls aged 8–11 will be very aesthetically different from a dashboard for financial analysts. Build with the brief's real content and subject matter throughout.

## Design principles

For web designs, the hero is the first thing viewers will see. Open with the most characteristic thing in the subject's world, in the form that is most appropriate: a headline, an image, an animation, a live demo, an interactive moment, or other treatments. Be deliberate with your choice: a big number with a small label, supporting stats, and a gradient accent is the default treatment, so only use it if that's truly the best option.

Typography carries the personality of the page. You don't need a different typeface for display or headline text and body content: use one family or two, and if two, make them clearly distinct.

Choose your typefaces deliberately, not the default families you would reach for on any other project, and set a clear type scale following the default guidance of The Elements of Typographic Style with intentional weights, widths, and spacing. When type is used as a headline or visual element, use the type treatment itself as an active part of the design, not a neutral delivery vehicle for the content.

Default to line lengths of less than 80 characters. Serif typefaces can have slightly longer line lengths; give serif body text slightly more line-height than a sans-serif.

Avoid these default typographic treatments; they are the commonest tells of a generated page:
- Accenting just a single word or phrase in a headline, like putting one word in italic/bold or a different color.
- Using all caps for labels.
- Adding unnecessary typographic labels above content.

Visual structure is information. Structural devices like outlines, borders, numbering, eyebrows, dividers, labels, etc., encode useful information about the content rather than decorate it. Many generic designs use numbered markers (01 / 02 / 03), but that's only appropriate if the content actually is a sequence — like a stepped process or a timeline. Before adding numbered markers, check the content really is a sequence.

Use non-user-triggered motion sparingly and deliberately, only to draw attention. A single orchestrated moment — one page-load sequence or one reveal — lands better than scattered effects; fade-and-slide-up entrances on each section and hover transitions on every card are the generic default and read as AI-generated. Motion that answers a person's action (opening, expanding, confirming) is welcome when it shows what changed.

Consider written content carefully. Often a design brief may not contain real content, and it's up to you to come up with copy and placeholder content. Copy can make a design feel as templated as the design itself. See the below section on writing for more guidance.

## Process: plan, review against the brief, build, critique

For calibration, AI-generated design right now clusters around some traits:
1. a warm cream background (near #F4F1EA) with a high-contrast serif display and a terracotta or warm-clay accent (often near #D97757 — Anthropic's own Claude-interaction accent, so on a user's brief it reads as a tell);
2. a near-black background with a single bright acid-green or vermilion accent;
3. a broadsheet-style layout with hairline rules, zero border-radius, and dense newspaper-like columns;
4. the SaaS-card kit: content chopped into identical rounded cards, one border-radius on everything regardless of hierarchy, the same soft grey shadow (rgba(0,0,0,.1)) under each, and gradient washes as decoration;
5. template chrome that appears whatever the subject: a tracked-out ALL-CAPS eyebrow label above every heading; meta strings joined with middle dots ('A · B · C'); labels built as 'WORD — fragment' with a spaced em dash; tinted near-black (#0B0B0B, #111) standing in for black; a monospace face for small data labels; a '→' appended to link and button text.

All traits are legitimate for some briefs, but they are defaults rather than choices, and they appear regardless of subject. Where the brief pins down a visual direction, follow it exactly — the brief's own words always win, including when it asks for one of these looks. Where it leaves an axis free, don't spend that freedom on one of these defaults. As with a hired human designer, there's often a careful balance between doing what you're good at and taking each project as a chance to experiment and learn.

Work in two passes. First, brainstorm a short design plan based on the client's design brief: create a compact token system with color, type, layout, and principles.
- Color: describe the core base palette as 4–6 named hex values.
- Type: the typefaces and their roles.
- Layout: a layout concept, using one-sentence prose descriptions and ASCII wireframes to ideate and compare. Include alignment guidance; should the content be left aligned, center aligned, justified?
- Principles: the high-level guidance for what makes this page unique.

Then review that plan against the brief before building: if any part of it reads like the generic default you would produce for any similar page (work through a similar prompt to see if you arrive somewhere similar) rather than a choice made for this specific brief — revise that part, say what you changed and why. Only after you've confirmed the relative uniqueness of your design plan should you start to write the code, following the revised plan.

When writing the code, be careful of structuring your CSS selector specificities. It's easy to generate CSS classes that cancel each other out (especially with a type-based selector like .section and an element-based selector like .cta). This can happen often with padding/margin between sections.

## Restraint and self-critique

Spend your boldness in one place. Let one element be the memorable thing, keep everything around it quiet and disciplined, and cut any decoration that does not serve the brief. Build to a quality floor without announcing it: responsive down to mobile, visible keyboard focus, reduced motion respected, visually accessible, harmonious color palettes. Critique your own work as you build, taking screenshots to review if your environment supports it — a picture is worth 1000 tokens. Consider Chanel's advice: before leaving the house, take a look in the mirror and remove one accessory. Human creatives have memory and always try to do something new, so if you have a space to quickly jot down notes about what you've tried, it can help you in future passes.

## More on writing in design

Words appear in a design for one reason: to make it easier to understand and use. They are design content, not decoration. Bring the same intentionality and minimalism to copywriting that you would bring to spacing and color. Before writing anything, ask what the design needs to say, and how it can best be said to help the person navigate the experience.

Write from the end user's perspective. Name things by what users will understand in simple language, not by how the system is built. A user manages notifications, not webhook config. Describe what something is or does in plain terms rather than selling it. Being specific and legible to new users is always better than being clever.

Use active voice as default. A CTA says exactly what happens when it is used: "Save changes," not "Submit." An action keeps the same name through the whole flow, so the button that says "Publish" produces a toast that says "Published." The vocabulary of an interface is the signposting for someone navigating the product. Cohesion and consistency are how people learn their way around.

Treat failure and emptiness as moments for direction, not mood. Explain what went wrong and how to fix it, in the interface's voice rather than a person's. Errors don't apologize, and they are never vague about what happened. An empty screen is an invitation to act.

Keep the tone conversational: plain verbs, sentence case, no filler, with tone matched to the brand and the audience. Let each written element do exactly one job.

## Example · a lead and reading column that reflow together

\`\`\`html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>The night shift</title>
<style>
body{margin:0;background:#eef4fa;color:#102e50}
main{max-width:68rem;margin:auto;padding:clamp(1rem,5vw,4rem);display:grid;gap:2rem;align-items:start}
header{border-top:4px solid #145ca4;padding-top:1rem;color:#145ca4;font:600 1rem system-ui}
h1{font:clamp(2.6rem,7vw,5rem)/1.02 system-ui,sans-serif;letter-spacing:-.04em;color:#102e50}
article{font:1.12rem/1.65 system-ui;max-width:40em}
@media(min-width:48rem){main{grid-template-columns:2fr 3fr}}
</style></head>
<body>
<main><header><time>04:10</time><h1>The night shift</h1></header>
<article><h2>Before the first train</h2><p>At 04:10, the platform lights come on in sequence. A maintenance crew walks the line one last time.</p></article></main></body></html>
\`\`\`

At narrow widths let labels wrap, preserve zoom and avoid page-wide horizontal scrolling. Provide a text equivalent for meaningful graphics. If motion helps explain a change, honor reduced motion and keep the resting state useful.\n`;

const dashboard = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted tool calls, runtime and file delivery.
https://github.com/anthropics/knowledge-work-plugins/blob/f25a35d97b8f776bae5361a19172c4d23b7694d6/data/skills/build-dashboard/SKILL.md -->

# Build Interactive Dashboards

Build a self-contained interactive HTML dashboard with charts, filters, tables, and professional styling. Opens directly in a browser -- no server or dependencies required.

## Workflow

### 1. Understand the Dashboard Requirements

Determine:

- **Purpose**: Executive overview, operational monitoring, deep-dive analysis, team reporting
- **Audience**: Who will use this dashboard?
- **Key metrics**: What numbers matter most?
- **Dimensions**: What should users be able to filter or slice by?
- **Data source**: Live query, pasted data, CSV file, or sample data

### 2. Gather the Data

**If an authorized data source is connected:**
1. Query the necessary data
2. Embed the results as JSON within the HTML file

**If data is pasted or uploaded:**
1. Parse and clean the data
2. Embed as JSON in the dashboard

**If working from a description without data:**
1. Create a realistic sample dataset matching the described schema
2. Note in the dashboard that it uses sample data
3. Provide instructions for swapping in real data

### 3. Design the Dashboard Layout

Follow a standard dashboard layout pattern:

\`\`\`
┌──────────────────────────────────────────────────┐
│  Dashboard Title                    [Filters ▼]  │
├────────────┬────────────┬────────────┬───────────┤
│  KPI Card  │  KPI Card  │  KPI Card  │ KPI Card  │
├────────────┴────────────┼────────────┴───────────┤
│                         │                        │
│    Primary Chart        │   Secondary Chart      │
│    (largest area)       │                        │
│                         │                        │
├─────────────────────────┴────────────────────────┤
│                                                  │
│    Detail Table (sortable, scrollable)           │
│                                                  │
└──────────────────────────────────────────────────┘
\`\`\`

**Adapt the layout to the content:**
- 2-4 KPI cards at the top for headline numbers
- 1-3 charts in the middle section for trends and breakdowns
- Optional detail table at the bottom for drill-down data
- Filters in the header or sidebar depending on complexity

### 4. Build the HTML Dashboard

Generate a single self-contained HTML file. For the base template, KPI cards and chart patterns, use \`read_skill_file\` with this \`skill_id\` and \`references/dashboard-charts.md\`. For the original responsive CSS see \`references/dashboard-styles.md\`. The file includes:

**Structure (HTML):**
- Semantic HTML5 layout
- Responsive grid using CSS Grid or Flexbox
- Filter controls (dropdowns, date pickers, toggles)
- KPI cards with values and labels
- Chart containers
- Data table with sortable headers

**Styling (CSS):**
- Professional color scheme (clean whites, grays, with accent colors for data)
- Card-based layout with subtle shadows
- Consistent typography (system fonts for fast loading)
- Responsive design that works on different screen sizes
- Print-friendly styles

**Interactivity (JavaScript):**
- Chart.js for interactive charts when a permitted copy can be embedded inline
- Filter dropdowns that update all charts and tables simultaneously
- Sortable table columns
- Hover tooltips on charts with touch and keyboard equivalents
- Number formatting (commas, currency, percentages)

**Data (embedded JSON):**
- All data embedded directly in the HTML as JavaScript variables
- No external data fetches required
- Dashboard works completely offline

### 5. Implement Chart Types

Use Chart.js if an offline copy is available to embed. Otherwise use inline SVG or native HTML with the same data and encodings. Common dashboard chart patterns:

- **Line chart**: Time series trends
- **Bar chart**: Category comparisons
- **Doughnut chart**: Composition (when <6 categories)
- **Stacked bar**: Composition over time
- **Mixed (bar + line)**: Volume with rate overlay

### 6. Add Interactivity

Read \`references/dashboard-filters.md\` for dropdown filters, date range filters, combined filter logic and sortable tables. See \`references/dashboard-charts.md\` for updating charts after a filter change.

### 7. Save and Check

1. Save the dashboard as an HTML file with a descriptive name (e.g., \`sales_dashboard.html\`) using \`write_file\`.
2. Verify the saved receipt. For a long file, follow \`references/delivery.md\`.
3. Check the rendering if supported. State which checks were actually run.
4. Provide instructions for updating data or customizing

Define the unit, time window, grouping, inclusion rules and missing values before computing. Preserve conflicts and explain exclusions. Keep averages and peaks distinct. For a large input, use available computation tools to aggregate verified rows before writing. Include only the data needed for the requested interaction. Never hide required records to save space. For embedded JSON escape literal < characters as \\u003c so a data value cannot end the script element.

Drive every changing headline, chart and detail row from the same filtered data. Label units, show active filters and give an empty state distinct from a total of zero. Test that subtotals reconcile, switching back restores totals, and selecting one group does not leave another group's narrative.

## Example · linked summary and monthly bars

\`\`\`html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Repair log · Q2</title>
<style>
body{margin:2rem auto;max-width:38rem;padding:0 1rem;font:1rem/1.5 system-ui;color:#152f32;background:#f8f6f0}
select{font:inherit;min-height:44px;padding:0 .75rem}
output{display:block;font-size:2rem;font-weight:700;margin-top:1rem}
p{display:grid;grid-template-columns:3rem 1fr 3ch;align-items:center;gap:.6rem}
meter{width:100%;height:1.8rem}
</style></head>
<body>
<main><h1>Repairs completed in Q2</h1>
<label>Station <select id="station"><option>All</option><option>East</option><option>West</option></select></label>
<output id="total" aria-live="polite"></output><div id="months"></div>
<small>Source · Confirmed entries in the repair log. Pending rows excluded.</small></main>
<script>
const data = [['Apr',21,14],['May',17,24],['Jun',26,23]];
const station = document.querySelector('#station');
const scale = Math.max(1,...data.map(([,east,west]) => east + west));
function render() {
  const rows = data.map(([month,east,west]) => [month,
    station.value === 'East' ? east : station.value === 'West' ? west : east + west]);
  document.querySelector('#total').textContent = rows.reduce((sum,row) => sum + row[1],0) + ' repairs';
  const months = document.querySelector('#months');
  months.replaceChildren();
  for (const [month,count] of rows) {
    const row = document.createElement('p');
    const bar = document.createElement('meter');
    bar.max = scale;
    bar.value = count;
    bar.setAttribute('aria-hidden','true');
    row.append(month,bar,String(count));
    months.append(row);
  }
}
station.addEventListener('change',render);
render();
</script></body></html>
\`\`\`

The common scale covers all months. Recalculate it when the data changes. Here the all-station total is 125, East is 64 and West is 61.

## Performance Considerations for Large Datasets

### Data Size Guidelines

| Data Size | Approach |
|---|---|
| <1,000 rows | Embed directly in HTML. Full interactivity. |
| 1,000 - 10,000 rows | Embed in HTML. May need to pre-aggregate for charts. |
| 10,000 - 100,000 rows | Pre-aggregate with an available data tool. Embed only aggregated data. |
| >100,000 rows | Not suitable for client-side dashboard. Use a BI tool or paginate. |

### Pre-Aggregation Pattern

Instead of embedding raw data and aggregating in the browser:

\`\`\`javascript
// DON'T: embed 50,000 raw rows
const RAW_DATA = [/* 50,000 rows */];

// DO: pre-aggregate before embedding
const CHART_DATA = {
    monthly_revenue: [
        { month: '2024-01', revenue: 150000, orders: 1200 },
        { month: '2024-02', revenue: 165000, orders: 1350 },
        // ... 12 rows instead of 50,000
    ],
    top_products: [
        { product: 'Widget A', revenue: 45000 },
        // ... 10 rows
    ],
    kpis: {
        total_revenue: 1980000,
        total_orders: 15600,
        avg_order_value: 127,
    }
};
\`\`\`

### Chart Performance

- Limit line charts to <500 data points per series (downsample if needed)
- Limit bar charts to <50 categories
- For scatter plots, cap at 1,000 points (use sampling for larger datasets)
- Disable animations for dashboards with many charts: \`animation: false\` in Chart.js options
- Use \`Chart.update('none')\` instead of \`Chart.update()\` for filter-triggered updates

### DOM Performance

- Limit data tables to 100-200 visible rows. Add pagination for more.
- Use \`requestAnimationFrame\` for coordinated chart updates
- Avoid rebuilding the entire DOM on filter change -- update only changed elements

\`\`\`javascript
// Efficient table pagination
function renderTablePage(data, page, pageSize = 50) {
    const start = page * pageSize;
    const end = Math.min(start + pageSize, data.length);
    const pageData = data.slice(start, end);
    // Render only pageData
    // Show pagination controls: "Showing 1-50 of 2,340"
}
\`\`\`

## Examples

\`\`\`
Create a monthly sales HTML dashboard with revenue trend, top products, and regional breakdown. Data is in the orders table.
\`\`\`

\`\`\`
Here's our support ticket data [pastes CSV]. Build an HTML dashboard showing volume by priority, response time trends, and resolution rates.
\`\`\`

\`\`\`
Create a template executive HTML dashboard for a SaaS company showing MRR, churn, new customers, and NPS. Use sample data.
\`\`\`

## Tips

- Dashboards are fully self-contained HTML files -- share them with anyone by sending the file
- For real-time dashboards, consider connecting to a BI tool instead. These dashboards are point-in-time snapshots
- Request "dark mode" or "presentation mode" for different styling
- You can request a specific color scheme to match your brand\n`;

const dashboardCharts = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline library loading and runtime handling of chart colors and empty results.
https://github.com/anthropics/knowledge-work-plugins/blob/f25a35d97b8f776bae5361a19172c4d23b7694d6/data/skills/build-dashboard/SKILL.md -->

## Base Template

Every dashboard follows this structure. Complete the placeholder methods and data before saving. The snippets below use the six chart colors from \`references/dashboard-styles.md\`.

\`\`\`html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Dashboard Title</title>
    <!-- If available, inline the permitted Chart.js bundle here and any required date adapter. -->
    <style>
        /* Dashboard styles go here */
    </style>
</head>
<body>
    <div class="dashboard-container">
        <header class="dashboard-header">
            <h1>Dashboard Title</h1>
            <div class="filters">
                <!-- Filter controls -->
            </div>
        </header>

        <section class="kpi-row">
            <!-- KPI cards -->
        </section>

        <section class="chart-row">
            <!-- Chart containers -->
        </section>

        <section class="table-section">
            <!-- Data table -->
        </section>

        <footer class="dashboard-footer">
            <span>Data as of: <span id="data-date"></span></span>
        </footer>
    </div>

    <script>
        // Embedded data
        const DATA = [];
        const COLORS = ['#4C72B0', '#DD8452', '#55A868', '#C44E52', '#8172B3', '#937860'];

        // Dashboard logic
        class Dashboard {
            constructor(data) {
                this.rawData = data;
                this.filteredData = data;
                this.charts = {};
                this.init();
            }

            init() {
                this.setupFilters();
                this.renderKPIs();
                this.renderCharts();
                this.renderTable();
            }

            applyFilters() {
                // Filter logic
                this.filteredData = this.rawData.filter(row => {
                    // Apply each active filter
                    return true; // placeholder
                });
                this.renderKPIs();
                this.updateCharts();
                this.renderTable();
            }

            // ... methods for each section
        }

        const dashboard = new Dashboard(DATA);
    </script>
</body>
</html>
\`\`\`

## KPI Card Pattern

\`\`\`html
<div class="kpi-card">
    <div class="kpi-label">Total Revenue</div>
    <div class="kpi-value" id="kpi-revenue">$0</div>
    <div class="kpi-change positive" id="kpi-revenue-change">+0%</div>
</div>
\`\`\`

\`\`\`javascript
function renderKPI(elementId, value, previousValue, format = 'number') {
    const el = document.getElementById(elementId);
    const changeEl = document.getElementById(elementId + '-change');

    // Format the value
    el.textContent = formatValue(value, format);

    // Calculate and display change
    if (Number.isFinite(previousValue) && previousValue !== 0) {
        const pctChange = ((value - previousValue) / previousValue) * 100;
        const sign = pctChange >= 0 ? '+' : '';
        changeEl.textContent = \`\${sign}\${pctChange.toFixed(1)}% vs prior period\`;
        changeEl.className = \`kpi-change \${pctChange >= 0 ? 'positive' : 'negative'}\`;
    } else {
        changeEl.textContent = '';
        changeEl.className = 'kpi-change';
    }
}

function formatValue(value, format) {
    switch (format) {
        case 'currency':
            if (value >= 1e6) return \`$\${(value / 1e6).toFixed(1)}M\`;
            if (value >= 1e3) return \`$\${(value / 1e3).toFixed(1)}K\`;
            return \`$\${value.toFixed(0)}\`;
        case 'percent':
            return \`\${value.toFixed(1)}%\`;
        case 'number':
            if (value >= 1e6) return \`\${(value / 1e6).toFixed(1)}M\`;
            if (value >= 1e3) return \`\${(value / 1e3).toFixed(1)}K\`;
            return value.toLocaleString();
        default:
            return value.toString();
    }
}
\`\`\`

## Chart.js Integration

### Chart Container Pattern

\`\`\`html
<div class="chart-container">
    <h3 class="chart-title">Monthly Revenue Trend</h3>
    <canvas id="revenue-chart"></canvas>
</div>
\`\`\`

### Line Chart

\`\`\`javascript
function createLineChart(canvasId, labels, datasets) {
    const ctx = document.getElementById(canvasId).getContext('2d');
    return new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: datasets.map((ds, i) => ({
                label: ds.label,
                data: ds.data,
                borderColor: COLORS[i % COLORS.length],
                backgroundColor: COLORS[i % COLORS.length] + '20',
                borderWidth: 2,
                fill: ds.fill || false,
                tension: 0.3,
                pointRadius: 3,
                pointHoverRadius: 6,
            }))
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false,
            },
            plugins: {
                legend: {
                    position: 'top',
                    labels: { usePointStyle: true, padding: 20 }
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            return \`\${context.dataset.label}: \${formatValue(context.parsed.y, 'currency')}\`;
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: { display: false }
                },
                y: {
                    beginAtZero: true,
                    ticks: {
                        callback: function(value) {
                            return formatValue(value, 'currency');
                        }
                    }
                }
            }
        }
    });
}
\`\`\`

### Bar Chart

\`\`\`javascript
function createBarChart(canvasId, labels, data, options = {}) {
    const ctx = document.getElementById(canvasId).getContext('2d');
    const isHorizontal = options.horizontal || labels.length > 8;

    return new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: options.label || 'Value',
                data: data,
                backgroundColor: options.colors || COLORS.map(c => c + 'CC'),
                borderColor: options.colors || COLORS,
                borderWidth: 1,
                borderRadius: 4,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            indexAxis: isHorizontal ? 'y' : 'x',
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            return formatValue(context.parsed[isHorizontal ? 'x' : 'y'], options.format || 'number');
                        }
                    }
                }
            },
            scales: {
                x: {
                    beginAtZero: true,
                    grid: { display: isHorizontal },
                    ticks: isHorizontal ? {
                        callback: function(value) {
                            return formatValue(value, options.format || 'number');
                        }
                    } : {}
                },
                y: {
                    beginAtZero: !isHorizontal,
                    grid: { display: !isHorizontal },
                    ticks: !isHorizontal ? {
                        callback: function(value) {
                            return formatValue(value, options.format || 'number');
                        }
                    } : {}
                }
            }
        }
    });
}
\`\`\`

### Doughnut Chart

\`\`\`javascript
function createDoughnutChart(canvasId, labels, data) {
    const ctx = document.getElementById(canvasId).getContext('2d');
    return new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: labels,
            datasets: [{
                data: data,
                backgroundColor: COLORS.map(c => c + 'CC'),
                borderColor: '#ffffff',
                borderWidth: 2,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '60%',
            plugins: {
                legend: {
                    position: 'right',
                    labels: { usePointStyle: true, padding: 15 }
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            const total = context.dataset.data.reduce((a, b) => a + b, 0);
                            if (!total) return \`\${context.label}: \${formatValue(context.parsed, 'number')}\`;
                            const pct = ((context.parsed / total) * 100).toFixed(1);
                            return \`\${context.label}: \${formatValue(context.parsed, 'number')} (\${pct}%)\`;
                        }
                    }
                }
            }
        }
    });
}
\`\`\`

### Updating Charts on Filter Change

\`\`\`javascript
function updateChart(chart, newLabels, newData) {
    chart.data.labels = newLabels;

    // Retain each series and clear it when the selected filter has no rows.
    const series = Array.isArray(newData[0]) ? newData : [newData];
    chart.data.datasets.forEach((dataset, i) => {
        dataset.data = series[i] ?? [];
    });

    chart.update('none'); // 'none' disables animation for instant update
}
\`\`\`\n`;

const dashboardFilters = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline packaging, inclusive report dates, text-safe table cells and per-table sorting.
https://github.com/anthropics/knowledge-work-plugins/blob/f25a35d97b8f776bae5361a19172c4d23b7694d6/data/skills/build-dashboard/SKILL.md -->

## Filter and Interactivity Implementation

### Dropdown Filter

\`\`\`html
<div class="filter-group">
    <label for="filter-region">Region</label>
    <select id="filter-region" onchange="dashboard.applyFilters()">
        <option value="all">All Regions</option>
    </select>
</div>
\`\`\`

\`\`\`javascript
function populateFilter(selectId, data, field) {
    const select = document.getElementById(selectId);
    const values = [...new Set(data.map(d => d[field]))].sort();

    // Keep the "All" option, add unique values
    values.forEach(val => {
        const option = document.createElement('option');
        option.value = val;
        option.textContent = val;
        select.appendChild(option);
    });
}

function getFilterValue(selectId) {
    const val = document.getElementById(selectId).value;
    return val === 'all' ? null : val;
}
\`\`\`

### Date Range Filter

\`\`\`html
<div class="filter-group">
    <label>Date Range</label>
    <input type="date" id="filter-date-start" onchange="dashboard.applyFilters()">
    <span>to</span>
    <input type="date" id="filter-date-end" onchange="dashboard.applyFilters()">
</div>
\`\`\`

\`\`\`javascript
// Set timeZone to the report's IANA zone and label it on the dashboard.
// Keep calendar dates as YYYY-MM-DD. Use a Z or explicit offset for instants.
// Use timestamps without an offset only for known report-local times.
function filterByDateRange(data, dateField, startDate, endDate, timeZone = 'UTC') {
    if (!startDate && !endDate) return data;
    const calendar = new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
    });

    function reportDay(value) {
        if (typeof value !== 'string') return null;
        const date = value.slice(0, 10);
        if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) return null;
        const midnight = new Date(date);
        if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
        if (value === date) return date;
        const stamp = value.replace(' ', 'T');
        if (stamp[10] !== 'T') return null;
        const zoned = /(?:Z|[+-]\\d{2}:?\\d{2})$/i.test(stamp);
        const instant = new Date(zoned ? stamp : stamp + 'Z');
        if (!Number.isFinite(instant.getTime())) return null;
        if (!zoned || timeZone === 'UTC') return instant.toISOString().slice(0, 10);
        const parts = Object.fromEntries(calendar.formatToParts(instant).map(p => [p.type, p.value]));
        return [parts.year, parts.month, parts.day].join('-');
    }

    return data.filter(row => {
        const day = reportDay(row[dateField]);
        return day !== null && (!startDate || day >= startDate) && (!endDate || day <= endDate);
    });
}
\`\`\`

### Combined Filter Logic

\`\`\`javascript
applyFilters() {
    const region = getFilterValue('filter-region');
    const category = getFilterValue('filter-category');
    const startDate = document.getElementById('filter-date-start').value;
    const endDate = document.getElementById('filter-date-end').value;

    const rows = filterByDateRange(this.rawData, 'date', startDate, endDate, this.timeZone);
    this.filteredData = rows.filter(row => {
        if (region && row.region !== region) return false;
        if (category && row.category !== category) return false;
        return true;
    });

    this.renderKPIs();
    this.updateCharts();
    this.renderTable();
}
\`\`\`

### Sortable Table

\`\`\`javascript
function renderTable(containerId, data, columns) {
    const container = document.getElementById(containerId);
    let sortCol = null;
    let sortDir = 'desc';

    const table = document.createElement('table');
    table.className = 'data-table';
    const header = table.createTHead().insertRow();
    const body = table.createTBody();
    const buttons = columns.map(col => {
        const th = document.createElement('th');
        const button = document.createElement('button');
        button.type = 'button';
        button.addEventListener('click', () => sortTable(col.field));
        th.append(button);
        header.append(th);
        return button;
    });
    container.replaceChildren(table);

    function render(sortedData) {
        columns.forEach((col, i) => {
            const arrow = sortCol === col.field
                ? (sortDir === 'asc' ? ' ▲' : ' ▼')
                : '';
            buttons[i].textContent = col.label + arrow;
        });
        body.replaceChildren();
        sortedData.forEach(row => {
            const tr = body.insertRow();
            columns.forEach(col => {
                const value = row[col.field];
                tr.insertCell().textContent = value == null ? '' : col.format ? formatValue(value, col.format) : value;
            });
        });
    }

    function sortTable(field) {
        if (sortCol === field) {
            sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        } else {
            sortCol = field;
            sortDir = 'desc';
        }
        const sorted = [...data].sort((a, b) => {
            const aVal = a[field], bVal = b[field];
            const cmp = aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
            return sortDir === 'asc' ? cmp : -cmp;
        });
        render(sorted);
    }

    render(data);
}
\`\`\`\n`;

const dashboardStyles = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline packaging.
https://github.com/anthropics/knowledge-work-plugins/blob/f25a35d97b8f776bae5361a19172c4d23b7694d6/data/skills/build-dashboard/SKILL.md -->

## CSS Styling for Dashboards

### Color System

\`\`\`css
:root {
    /* Background layers */
    --bg-primary: #f8f9fa;
    --bg-card: #ffffff;
    --bg-header: #1a1a2e;

    /* Text */
    --text-primary: #212529;
    --text-secondary: #6c757d;
    --text-on-dark: #ffffff;

    /* Accent colors for data */
    --color-1: #4C72B0;
    --color-2: #DD8452;
    --color-3: #55A868;
    --color-4: #C44E52;
    --color-5: #8172B3;
    --color-6: #937860;

    /* Status colors */
    --positive: #28a745;
    --negative: #dc3545;
    --neutral: #6c757d;

    /* Spacing */
    --gap: 16px;
    --radius: 8px;
}
\`\`\`

### Layout

\`\`\`css
* {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
}

body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: var(--bg-primary);
    color: var(--text-primary);
    line-height: 1.5;
}

.dashboard-container {
    max-width: 1400px;
    margin: 0 auto;
    padding: var(--gap);
}

.dashboard-header {
    background: var(--bg-header);
    color: var(--text-on-dark);
    padding: 20px 24px;
    border-radius: var(--radius);
    margin-bottom: var(--gap);
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
}

.dashboard-header h1 {
    font-size: 20px;
    font-weight: 600;
}
\`\`\`

### KPI Cards

\`\`\`css
.kpi-row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: var(--gap);
    margin-bottom: var(--gap);
}

.kpi-card {
    background: var(--bg-card);
    border-radius: var(--radius);
    padding: 20px 24px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.kpi-label {
    font-size: 13px;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-bottom: 4px;
}

.kpi-value {
    font-size: 28px;
    font-weight: 700;
    color: var(--text-primary);
    margin-bottom: 4px;
}

.kpi-change {
    font-size: 13px;
    font-weight: 500;
}

.kpi-change.positive { color: var(--positive); }
.kpi-change.negative { color: var(--negative); }
\`\`\`

### Chart Containers

\`\`\`css
.chart-row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(400px, 1fr));
    gap: var(--gap);
    margin-bottom: var(--gap);
}

.chart-container {
    background: var(--bg-card);
    border-radius: var(--radius);
    padding: 20px 24px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.chart-container h3 {
    font-size: 14px;
    font-weight: 600;
    color: var(--text-primary);
    margin-bottom: 16px;
}

.chart-container canvas {
    max-height: 300px;
}
\`\`\`

### Filters

\`\`\`css
.filters {
    display: flex;
    gap: 12px;
    align-items: center;
    flex-wrap: wrap;
}

.filter-group {
    display: flex;
    align-items: center;
    gap: 6px;
}

.filter-group label {
    font-size: 12px;
    color: rgba(255, 255, 255, 0.7);
}

.filter-group select,
.filter-group input[type="date"] {
    padding: 6px 10px;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.1);
    color: var(--text-on-dark);
    font-size: 13px;
}

.filter-group select option {
    background: var(--bg-header);
    color: var(--text-on-dark);
}
\`\`\`

### Data Table

\`\`\`css
.table-section {
    background: var(--bg-card);
    border-radius: var(--radius);
    padding: 20px 24px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
    overflow-x: auto;
}

.data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
}

.data-table thead th {
    text-align: left;
    padding: 10px 12px;
    border-bottom: 2px solid #dee2e6;
    color: var(--text-secondary);
    font-weight: 600;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    white-space: nowrap;
    user-select: none;
}

.data-table thead th:hover {
    color: var(--text-primary);
    background: #f8f9fa;
}

.data-table tbody td {
    padding: 10px 12px;
    border-bottom: 1px solid #f0f0f0;
}

.data-table tbody tr:hover {
    background: #f8f9fa;
}

.data-table tbody tr:last-child td {
    border-bottom: none;
}
\`\`\`

### Responsive Design

\`\`\`css
@media (max-width: 768px) {
    .dashboard-header {
        flex-direction: column;
        align-items: flex-start;
    }

    .kpi-row {
        grid-template-columns: repeat(2, 1fr);
    }

    .chart-row {
        grid-template-columns: 1fr;
    }

    .filters {
        flex-direction: column;
        align-items: flex-start;
    }
}

@media print {
    body { background: white; }
    .dashboard-container { max-width: none; }
    .filters { display: none; }
    .chart-container { break-inside: avoid; }
    .kpi-card { border: 1px solid #dee2e6; box-shadow: none; }
}
\`\`\`\n`;

const playground = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted tool calls, runtime and file delivery.
https://github.com/anthropics/claude-plugins-official/blob/03ee161f621d745fa84a4b88e935cebdbf446fd3/plugins/playground/skills/playground/SKILL.md -->

# Playground Builder

A playground is a self-contained HTML file with interactive controls on one side, a live preview on the other, and a prompt output at the bottom with a copy button. The user adjusts controls, explores visually, then copies the generated prompt back into Claude.

## When to use this skill

When the user asks for an interactive playground, explorer, or visual tool for a topic — especially when the input space is large, visual, or structural and hard to express as plain text.

## How to use this skill

1. **Identify the playground type** from the user's request
2. **Load the matching template** via \`read_skill_file\` with this \`skill_id\`:
   - \`templates/design-playground.md\` — Visual design decisions (components, layouts, spacing, color, typography)
   - \`templates/data-explorer.md\` — Data and query building (SQL, APIs, pipelines, regex)
   - \`templates/concept-map.md\` — Learning and exploration (concept maps, knowledge gaps, scope mapping)
   - \`templates/document-critique.md\` — Document review (suggestions with approve/reject/comment workflow)
   - \`templates/diff-review.md\` — Code review (git diffs, commits, PRs with line-by-line commenting)
   - \`templates/code-map.md\` — Codebase architecture (component relationships, data flow, layer diagrams)
3. **Follow the template** to build the playground. If the topic doesn't fit any template cleanly, use the one closest and adapt.
4. **Save the file.** Use \`write_file\` and confirm the receipt. Only report opening or testing the file if an available tool actually did so.

## Core requirements (every playground)

- **Single HTML file.** Inline all CSS and JS. No external dependencies.
- **Live preview.** Updates instantly on every control change. No "Apply" button.
- **Prompt output.** Natural language, not a value dump. Only mentions non-default choices. Includes enough context to act on without seeing the playground. Updates live.
- **Copy button.** Clipboard copy with brief "Copied!" feedback.
- **Sensible defaults + presets.** Looks good on first load. Include 3-5 named presets that snap all controls to a cohesive combination.
- **Dark theme.** System font for UI, monospace for code/values. Minimal chrome.

## State management pattern

Keep a single state object. Every control writes to it, every render reads from it.

\`\`\`javascript
const state = { /* all configurable values */ };

function updateAll() {
  renderPreview(); // update the visual
  updatePrompt();  // rebuild the prompt text
}
// Every control calls updateAll() on change
\`\`\`

## Prompt output pattern

\`\`\`javascript
function updatePrompt() {
  const parts = [];

  // Only mention non-default values
  if (state.borderRadius !== DEFAULTS.borderRadius) {
    parts.push(\`border-radius of \${state.borderRadius}px\`);
  }

  // Use qualitative language alongside numbers
  if (state.shadowBlur > 16) parts.push('a pronounced shadow');
  else if (state.shadowBlur > 0) parts.push('a subtle shadow');

  prompt.textContent = \`Update the card to use \${parts.join(', ')}.\`;
}
\`\`\`

## Common mistakes to avoid

- Prompt output is just a value dump → write it as a natural instruction
- Too many controls at once → group by concern, hide advanced in a collapsible section
- Preview doesn't update instantly → every control change must trigger immediate re-render
- No defaults or presets → starts empty or broken on load
- External dependencies → if CDN is down, playground is dead
- Prompt lacks context → include enough that it's actionable without the playground

On a phone, stack the panels as needed. Provide touch and keyboard access to actions that use hover or dragging. Show “Copied!” only after clipboard access succeeds. Keep the prompt selectable for manual copying if the viewer denies access.\n`;

const codeMap = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline packaging.
https://github.com/anthropics/claude-plugins-official/blob/03ee161f621d745fa84a4b88e935cebdbf446fd3/plugins/playground/skills/playground/templates/code-map.md -->

# Code Map Template

Use this template when the playground is about visualizing codebase architecture: component relationships, data flow, layer diagrams, system architecture with interactive commenting for feedback.

## Layout

\`\`\`
+-------------------+----------------------------------+
|                   |                                  |
|  Controls:        |  SVG Canvas                      |
|  • View presets   |  (nodes + connections)           |
|  • Layer toggles  |  with zoom controls              |
|  • Connection     |                                  |
|    type filters   |  Legend (bottom-left)            |
|                   |                                  |
|  Comments (n):    +----------------------------------+
|  • List of user   |  Prompt output                   |
|    comments with  |  [ Copy Prompt ]                 |
|    delete buttons |                                  |
+-------------------+----------------------------------+
\`\`\`

Code map playgrounds use an SVG canvas for the architecture diagram. Users click components to add comments, which become part of the generated prompt. Layer and connection filters let users focus on specific parts of the system.

## Control types for code maps

| Decision | Control | Example |
|---|---|---|
| System view | Preset buttons | Full System, Chat Flow, Data Flow, Agent System |
| Visible layers | Checkboxes | Client, Server, SDK, Data, External |
| Connection types | Checkboxes with color indicators | Data Flow (blue), Tool Calls (green), Events (red) |
| Component feedback | Click-to-comment modal | Opens modal with textarea for feedback |
| Zoom level | +/−/reset buttons | Scale SVG for detail |

## Canvas rendering

Use an \`<svg>\` element with dynamically generated nodes and paths. Key patterns:

- **Nodes:** Rounded rectangles with title and subtitle (file path)
- **Connections:** Curved paths (bezier) with arrow markers, styled by type
- **Layer organization:** Group nodes by Y-position bands (e.g., y: 30-80 = Client, y: 130-180 = Server)
- **Click-to-comment:** Click node → open modal → save comment → node gets visual indicator
- **Filtering:** Toggle visibility of nodes by layer, connections by type

\`\`\`javascript
const nodes = [
  { id: 'api-client', label: 'API Client', subtitle: 'src/api/client.ts',
    x: 100, y: 50, w: 140, h: 45, layer: 'client', color: '#dbeafe' },
  // ...
];

const connections = [
  { from: 'api-client', to: 'server', type: 'data-flow', label: 'HTTP' },
  { from: 'server', to: 'db', type: 'data-flow' },
  // ...
];

function renderDiagram() {
  const visibleNodes = nodes.filter(n => state.layers[n.layer]);
  // Draw connections first (under nodes), then nodes
  connections.forEach(c => drawConnection(c));
  visibleNodes.forEach(n => drawNode(n));
}
\`\`\`

## Connection types and styling

Define 3-5 connection types with distinct visual styles:

| Type | Color | Style | Use for |
|---|---|---|---|
| \`data-flow\` | Blue (#3b82f6) | Solid line | Request/response, data passing |
| \`tool-call\` | Green (#10b981) | Dashed (6,3) | Function calls, API invocations |
| \`event\` | Red (#ef4444) | Short dash (4,4) | Async events, pub/sub |
| \`skill-invoke\` | Orange (#f97316) | Long dash (8,4) | Plugin/skill activation |
| \`dependency\` | Gray (#6b7280) | Dotted | Import/require relationships |

Use SVG markers for arrowheads:

\`\`\`html
<marker id="arrowhead-blue" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
  <polygon points="0 0, 8 3, 0 6" fill="#3b82f6"/>
</marker>
\`\`\`

## Comment system

The key differentiator for code maps is click-to-comment functionality:

1. **Click node** → Open modal with component name, file path, textarea
2. **Save comment** → Add to comments list, mark node with visual indicator (colored border)
3. **View comments** → Sidebar list with component name, comment preview, delete button
4. **Delete comment** → Remove from list, update node visual, regenerate prompt

Comments should include the component context:

\`\`\`javascript
state.comments.push({
  id: Date.now(),
  target: node.id,
  targetLabel: node.label,
  targetFile: node.subtitle,
  text: userInput
});
\`\`\`

## Prompt output for code maps

The prompt combines system context with user comments:

\`\`\`
This is the [PROJECT NAME] architecture, focusing on the [visible layers].

Feedback on specific components:

**API Client** (src/api/client.ts):
I want to add retry logic with exponential backoff here.

**Database Manager** (src/db/manager.ts):
Can we add connection pooling? Current implementation creates new connections per request.

**Auth Middleware** (src/middleware/auth.ts):
This should validate JWT tokens and extract user context.
\`\`\`

Only include comments the user added. Mention which layers are visible if not showing the full system.

## Pre-populating with real data

For a specific codebase, pre-populate with:

- **Nodes:** 15-25 key components with real file paths
- **Connections:** 20-40 relationships based on actual imports/calls
- **Layers:** Logical groupings (UI, API, Business Logic, Data, External)
- **Presets:** "Full System", "Frontend Only", "Backend Only", "Data Flow"

Organize nodes in horizontal bands by layer, with consistent spacing.

## Layer color palette (light theme)

| Layer | Node fill | Description |
|---|---|---|
| Client/UI | #dbeafe (blue-100) | React components, hooks, pages |
| Server/API | #fef3c7 (amber-100) | Express routes, middleware, handlers |
| SDK/Core | #f3e8ff (purple-100) | Core libraries, SDK wrappers |
| Agent/Logic | #dcfce7 (green-100) | Business logic, agents, processors |
| Data | #fce7f3 (pink-100) | Database, cache, storage |
| External | #fbcfe8 (pink-200) | Third-party services, APIs |

## Example topics

- Codebase architecture explorer (modules, imports, data flow)
- Microservices map (services, queues, databases, API gateways)
- React component tree (components, hooks, context, state)
- API architecture (routes, middleware, controllers, models)
- Agent system (prompts, tools, skills, subagents)
- Data pipeline (sources, transforms, sinks, scheduling)
- Plugin/extension architecture (core, plugins, hooks, events)\n`;

const conceptMap = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline packaging.
https://github.com/anthropics/claude-plugins-official/blob/03ee161f621d745fa84a4b88e935cebdbf446fd3/plugins/playground/skills/playground/templates/concept-map.md -->

# Concept Map Template

Use this template when the playground is about learning, exploration, or mapping relationships: concept maps, knowledge gap identification, scope mapping, task decomposition with dependencies.

## Layout

\`\`\`
+--------------------------------------+
|  Canvas (draggable nodes, edges)     |
|  with tooltip on hover               |
+-------------------------+------------+
|                         |            |
|  Sidebar:               | Prompt     |
|  • Knowledge levels     | output     |
|  • Connection types     |            |
|  • Node list            | [Copy]     |
|  • Actions              |            |
+-------------------------+------------+
\`\`\`

Canvas-based playgrounds differ from the two-panel split. The interactive visual IS the control — users drag nodes and draw connections rather than adjusting sliders. The sidebar supplements with toggles and list controls.

## Control types for concept maps

| Decision | Control | Example |
|---|---|---|
| Knowledge level per node | Click-to-cycle button in sidebar list | Know → Fuzzy → Unknown |
| Connection type | Selector before drawing | calls, depends on, contains, reads from |
| Node arrangement | Drag on canvas | spatial layout reflects mental model |
| Which nodes to include | Toggle or checkbox per node | hide/show concepts |
| Actions | Buttons | Auto-layout (force-directed), clear edges, reset |

## Canvas rendering

Use a \`<canvas>\` element with manual draw calls. Key patterns:

- **Hit testing:** Check mouse position against node bounding circles on mousedown/mousemove
- **Drag:** On mousedown on a node, track offset and update position on mousemove
- **Edge drawing:** Click node A, then click node B. Draw arrow between them with the selected relationship type
- **Tooltips:** On hover, position a div absolutely over the canvas with description text
- **Force-directed auto-layout:** Simple spring simulation — repulsion between all pairs, attraction along edges, iterate 100-200 times with damping

\`\`\`javascript
function draw() {
  ctx.clearRect(0, 0, W, H);
  edges.forEach(e => drawEdge(e));  // edges first, under nodes
  nodes.forEach(n => drawNode(n));  // nodes on top
}
\`\`\`

## Prompt output for concept maps

The prompt should be a targeted learning request shaped by the user's knowledge markings:

> "I'm learning [CODEBASE/DOMAIN]. I already understand: [know nodes]. I'm fuzzy on: [fuzzy nodes]. I have no idea about: [unknown nodes]. Here are the relationships I want to understand: [edge list in natural language]. Please explain the fuzzy and unknown concepts, focusing on these relationships. Build on what I already know. Use concrete code references."

Only include edges the user drew. Only mention concepts they marked as fuzzy or unknown in the explanation request.

## Pre-populating with real data

For codebases or domains, pre-populate with:
- **Nodes:** 15-20 key concepts with real file paths and short descriptions
- **Edges:** 20-30 pre-drawn relationships based on actual architecture
- **Knowledge:** Default all to "Fuzzy" so the user adjusts from there
- **Presets:** "Zoom out" (hide internal nodes, show only top-level), "Focus on [layer]" (highlight nodes in one area)

## Example topics

- Codebase architecture map (modules, data flow, state management)
- Framework learning (how React hooks connect, Next.js data fetching layers)
- System design (services, databases, queues, caches and how they relate)
- Task decomposition (goals → sub-tasks with dependency arrows, knowledge tags)
- API surface map (endpoints grouped by resource, shared middleware, auth layers)\n`;

const dataExplorer = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline packaging and text-safe preview rendering.
https://github.com/anthropics/claude-plugins-official/blob/03ee161f621d745fa84a4b88e935cebdbf446fd3/plugins/playground/skills/playground/templates/data-explorer.md -->

# Data Explorer Template

Use this template when the playground is about data queries, APIs, pipelines, or structured configuration: SQL builders, API designers, regex builders, pipeline visuals, cron schedules.

## Layout

\`\`\`
+-------------------+----------------------+
|                   |                      |
|  Controls         |  Formatted output    |
|  grouped by:      |  (syntax-highlighted |
|  • Source/tables  |   code, or a         |
|  • Columns/fields |   visual diagram)    |
|  • Filters        |                      |
|  • Grouping       |                      |
|  • Ordering       |                      |
|  • Limits         |                      |
|                   +----------------------+
|                   |  Prompt output       |
|                   |  [ Copy Prompt ]     |
+-------------------+----------------------+
\`\`\`

## Control types by decision

| Decision | Control | Example |
|---|---|---|
| Select from available items | Clickable cards/chips | table names, columns, HTTP methods |
| Add filter/condition rows | Add button → row of dropdowns + input | WHERE column op value |
| Join type or aggregation | Dropdown per row | INNER/LEFT/RIGHT, COUNT/SUM/AVG |
| Limit/offset | Slider | result count 1–500 |
| Ordering | Dropdown + ASC/DESC toggle | order by column |
| On/off features | Toggle | show descriptions, include header |

## Preview rendering

Render syntax-highlighted output using \`<span>\` tags with color classes:

\`\`\`javascript
function renderPreview() {
  const el = document.getElementById('preview');
  // Highlight the SQL as text, including values typed into the playground.
  const tokens = /('[^']*')|\\b(SELECT|FROM|WHERE|JOIN|ON|GROUP BY|ORDER BY|LIMIT)\\b|\\b(users|orders|products)\\b/g;
  el.replaceChildren();
  let start = 0;
  for (const match of sql.matchAll(tokens)) {
    el.append(sql.slice(start, match.index));
    const span = document.createElement('span');
    span.className = match[1] ? 'str' : match[2] ? 'kw' : 'tbl';
    span.textContent = match[0];
    el.append(span);
    start = match.index + match[0].length;
  }
  el.append(sql.slice(start));
}
\`\`\`

For pipeline-style playgrounds, render a horizontal or vertical flow diagram using positioned divs with arrow connectors.

## Prompt output for data

Frame it as a specification of what to build, not the raw query itself:

> "Write a SQL query that joins orders to users on user_id, filters for orders after 2024-01-01 with total > $50, groups by user, and returns the top 10 users by order count."

Include the schema context (table names, column types) so the prompt is self-contained.

## Example topics

- SQL query builder (tables, joins, filters, group by, order by, limit)
- API endpoint designer (routes, methods, request/response field builder)
- Data transformation pipeline (source → filter → map → aggregate → output)
- Regex builder (sample strings, match groups, live highlight)
- Cron schedule builder (visual timeline, interval, day toggles)
- GraphQL query builder (type selection, field picker, nested resolvers)\n`;

const designPlayground = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline packaging.
https://github.com/anthropics/claude-plugins-official/blob/03ee161f621d745fa84a4b88e935cebdbf446fd3/plugins/playground/skills/playground/templates/design-playground.md -->

# Design Playground Template

Use this template when the playground is about visual design decisions: components, layouts, spacing, color, typography, animation, responsive behavior.

## Layout

\`\`\`
+-------------------+----------------------+
|                   |                      |
|  Controls         |  Live component/     |
|  grouped by:      |  layout preview      |
|  • Spacing        |  (renders in a       |
|  • Color          |   mock page or       |
|  • Typography     |   isolated card)     |
|  • Shadow/Border  |                      |
|  • Interaction    |                      |
|                   +----------------------+
|                   |  Prompt output       |
|                   |  [ Copy Prompt ]     |
+-------------------+----------------------+
\`\`\`

## Control types by decision

| Decision | Control | Example |
|---|---|---|
| Sizes, spacing, radius | Slider | border-radius 0–24px |
| On/off features | Toggle | show border, hover effect |
| Choosing from a set | Dropdown | font-family, easing curve |
| Colors | Hue + saturation + lightness sliders | shadow color, accent |
| Layout structure | Clickable cards | sidebar-left / top-nav / no-nav |
| Responsive behavior | Viewport-width slider | watch grid reflow at breakpoints |

## Preview rendering

Apply state values directly to a preview element's inline styles:

\`\`\`javascript
function renderPreview() {
  const el = document.getElementById('preview');
  el.style.borderRadius = state.radius + 'px';
  el.style.padding = state.padding + 'px';
  el.style.boxShadow = state.shadow
    ? \`0 \${state.shadowY}px \${state.shadowBlur}px rgba(0,0,0,\${state.shadowOpacity})\`
    : 'none';
}
\`\`\`

Show the preview on both light and dark backgrounds if relevant. Include a context toggle.

## Prompt output for design

Frame it as a direction to a developer, not a spec sheet:

> "Update the card to feel soft and elevated: 12px border-radius, 24px horizontal padding, a medium box-shadow (0 4px 12px rgba(0,0,0,0.1)). On hover, lift it with translateY(-1px) and deepen the shadow slightly."

If the user is working in Tailwind, suggest Tailwind classes. If raw CSS, use CSS properties.

## Example topics

- Button style explorer (radius, padding, weight, hover/active states)
- Card component (shadow depth, radius, content layout, image)
- Layout builder (sidebar width, content max-width, header height, grid)
- Typography scale (base size, ratio, line heights across h1-body-caption)
- Color palette generator (primary hue, derive secondary/accent/surface)
- Dashboard density (airy → compact slider that scales everything proportionally)
- Modal/dialog (width, overlay opacity, entry animation, corner radius)\n`;

const diffReview = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline packaging and access to commit data.
https://github.com/anthropics/claude-plugins-official/blob/03ee161f621d745fa84a4b88e935cebdbf446fd3/plugins/playground/skills/playground/templates/diff-review.md -->

# Diff Review Template

Use this template when the playground is about reviewing code diffs: git commits, pull requests, code changes with interactive line-by-line commenting for feedback.

## Layout

\`\`\`
+-------------------+----------------------------------+
|                   |                                  |
|  Commit Header:   |  Diff Content                    |
|  • Hash           |  (files with hunks)              |
|  • Message        |  with line numbers               |
|  • Author/Date    |  and +/- indicators              |
|                   |                                  |
+-------------------+----------------------------------+
|  Prompt Output Panel (fixed bottom-right)            |
|  [ Copy All ]                                        |
|  Shows all comments formatted for prompt             |
+------------------------------------------------------+
\`\`\`

Diff review playgrounds display git diffs with syntax highlighting. Users click lines to add comments, which become part of the generated prompt for code review feedback.

## Control types for diff review

| Feature | Control | Behavior |
|---|---|---|
| Line commenting | Click any diff line | Opens textarea below the line |
| Comment indicator | Badge on commented lines | Shows which lines have feedback |
| Save/Cancel | Buttons in comment box | Persist or discard comment |
| Copy prompt | Button in prompt panel | Copies all comments to clipboard |

## Diff rendering

Parse diff data into structured format for rendering:

\`\`\`javascript
const diffData = [
  {
    file: "path/to/file.py",
    hunks: [
      {
        header: "@@ -41,13 +41,13 @@ function context",
        lines: [
          { type: "context", oldNum: 41, newNum: 41, content: "unchanged line" },
          { type: "deletion", oldNum: 42, newNum: null, content: "removed line" },
          { type: "addition", oldNum: null, newNum: 42, content: "added line" },
        ]
      }
    ]
  }
];
\`\`\`

## Line type styling

| Type | Background | Text Color | Prefix |
|---|---|---|---|
| \`context\` | transparent | default | \` \` (space) |
| \`addition\` | green tint (#dafbe1 light / rgba(46,160,67,0.15) dark) | green (#1a7f37 light / #7ee787 dark) | \`+\` |
| \`deletion\` | red tint (#ffebe9 light / rgba(248,81,73,0.15) dark) | red (#cf222e light / #f85149 dark) | \`-\` |
| \`hunk-header\` | blue tint (#ddf4ff light) | blue (#0969da light) | \`@@\` |

## Comment system

Each diff line gets a unique identifier for comment tracking:

\`\`\`javascript
const comments = {}; // { lineId: commentText }

function selectLine(lineId, lineEl) {
  // Deselect previous
  document.querySelectorAll('.diff-line.selected').forEach(el =>
    el.classList.remove('selected'));
  document.querySelectorAll('.comment-box.active').forEach(el =>
    el.classList.remove('active'));

  // Select new
  lineEl.classList.add('selected');
  document.getElementById(\`comment-box-\${lineId}\`).classList.add('active');
}

function saveComment(lineId) {
  const textarea = document.getElementById(\`textarea-\${lineId}\`);
  const comment = textarea.value.trim();

  if (comment) {
    comments[lineId] = comment;
  } else {
    delete comments[lineId];
  }

  renderDiff(); // Re-render to show comment indicator
  updatePromptOutput();
}
\`\`\`

## Prompt output format

Generate a structured code review format:

\`\`\`javascript
function updatePromptOutput() {
  const commentKeys = Object.keys(comments);

  if (commentKeys.length === 0) {
    promptContent.innerHTML = '<span class="no-comments">Click on any line to add a comment...</span>';
    return;
  }

  let output = 'Code Review Comments:\\n\\n';

  commentKeys.forEach(lineId => {
    const lineEl = document.querySelector(\`[data-line-id="\${lineId}"]\`);
    const file = lineEl.dataset.file;
    const lineNum = lineEl.dataset.lineNum;
    const content = lineEl.dataset.content;

    output += \`📍 \${file}:\${lineNum}\\n\`;
    output += \`   Code: \${content.trim()}\\n\`;
    output += \`   Comment: \${comments[lineId]}\\n\\n\`;
  });

  promptContent.textContent = output;
}
\`\`\`

## Data attributes for line elements

Store metadata on each line element for prompt generation:

\`\`\`html
<div class="diff-line addition"
     data-line-id="0-1-5"
     data-file="src/utils/handler.py"
     data-line-num="45"
     data-content="subagent_id = tracker.register()">
\`\`\`

## Pre-populating with real data

To create a diff viewer for a specific commit:

1. Read the supplied patch or use an authorized tool to obtain the diff and available commit hash, subject, author and date.
2. Parse the output into the \`diffData\` structure
3. Include commit metadata in the header section

## Theme support

Support both light and dark modes:

\`\`\`css
/* Light mode */
body { background: #f6f8fa; color: #1f2328; }
.file-card { background: #ffffff; border: 1px solid #d0d7de; }
.diff-line.addition { background: #dafbe1; }
.diff-line.deletion { background: #ffebe9; }

/* Dark mode */
body { background: #0d1117; color: #c9d1d9; }
.file-card { background: #161b22; border: 1px solid #30363d; }
.diff-line.addition { background: rgba(46, 160, 67, 0.15); }
.diff-line.deletion { background: rgba(248, 81, 73, 0.15); }
\`\`\`

## Interactive features

- **Hover hint:** Show "Click to comment" tooltip on line hover
- **Comment indicator:** Badge (💬) on lines with saved comments
- **Toast notification:** "Copied to clipboard!" feedback on copy
- **Edit existing:** Allow editing previously saved comments

## Example topics

- Git commit review (single commit diff with line comments)
- Pull request review (multiple commits, file-level and line-level comments)
- Code diff comparison (before/after refactoring)
- Merge conflict resolution (showing both versions with annotations)
- Code audit (security review with findings per line)\n`;

const documentCritique = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline packaging.
https://github.com/anthropics/claude-plugins-official/blob/03ee161f621d745fa84a4b88e935cebdbf446fd3/plugins/playground/skills/playground/templates/document-critique.md -->

# Document Critique Template

Use this template when the playground helps review and critique documents: SKILL.md files, READMEs, specs, proposals, or any text that needs structured feedback with approve/reject/comment workflow.

## Layout

\`\`\`
+---------------------------+--------------------+
|                           |                    |
|  Document content         |  Suggestions panel |
|  with line numbers        |  (filterable list) |
|  and suggestion           |  • Approve         |
|  highlighting             |  • Reject          |
|                           |  • Comment         |
|                           |                    |
+---------------------------+--------------------+
|  Prompt output (approved + commented items)    |
|  [ Copy Prompt ]                               |
+------------------------------------------------+
\`\`\`

## Key components

### Document panel (left)
- Display full document with line numbers
- Highlight lines with suggestions using a colored left border
- Color-code by status: pending (amber), approved (green), rejected (red with opacity)
- Click a suggestion card to scroll to the relevant line

### Suggestions panel (right)
- Filter tabs: All / Pending / Approved / Rejected
- Stats in header showing counts for each status
- Each suggestion card shows:
  - Line reference (e.g., "Line 3" or "Lines 17-24")
  - The suggestion text
  - Action buttons: Approve / Reject / Comment (or Reset if already decided)
  - Optional textarea for user comments

### Prompt output (bottom)
- Generates a prompt only from approved suggestions and user comments
- Groups by: Approved Improvements, Additional Feedback, Rejected (for context)
- Copy button with "Copied!" feedback

## State structure

\`\`\`javascript
const suggestions = [
  {
    id: 1,
    lineRef: "Line 3",
    targetText: "description: Creates interactive...",
    suggestion: "The description is too long. Consider shortening.",
    category: "clarity",  // clarity, completeness, performance, accessibility, ux
    status: "pending",    // pending, approved, rejected
    userComment: ""
  },
  // ... more suggestions
];

let state = {
  suggestions: [...],
  activeFilter: "all",
  activeSuggestionId: null
};
\`\`\`

## Suggestion matching to lines

Match suggestions to document lines by parsing the lineRef:

\`\`\`javascript
const suggestion = state.suggestions.find(s => {
  const match = s.lineRef.match(/Line[s]?\\s*(\\d+)/);
  if (match) {
    const targetLine = parseInt(match[1]);
    return Math.abs(targetLine - lineNum) <= 2; // fuzzy match nearby lines
  }
  return false;
});
\`\`\`

## Document rendering

Handle markdown-style formatting inline:

\`\`\`javascript
// Skip \`\`\` lines, wrap content in code-block-wrapper
if (line.startsWith('\`\`\`')) {
  inCodeBlock = !inCodeBlock;
  // Open or close wrapper div
}

// Headers
if (line.startsWith('# ')) renderedLine = \`<h1>...</h1>\`;
if (line.startsWith('## ')) renderedLine = \`<h2>...</h2>\`;

// Inline formatting (outside code blocks)
renderedLine = renderedLine.replace(/\`([^\`]+)\`/g, '<code>$1</code>');
renderedLine = renderedLine.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
\`\`\`

## Prompt output generation

Only include actionable items:

\`\`\`javascript
function updatePrompt() {
  const approved = state.suggestions.filter(s => s.status === 'approved');
  const withComments = state.suggestions.filter(s => s.userComment?.trim());

  if (approved.length === 0 && withComments.length === 0) {
    // Show placeholder
    return;
  }

  let prompt = 'Please update [DOCUMENT] with the following changes:\\n\\n';

  if (approved.length > 0) {
    prompt += '## Approved Improvements\\n\\n';
    for (const s of approved) {
      prompt += \`**\${s.lineRef}:** \${s.suggestion}\`;
      if (s.userComment?.trim()) {
        prompt += \`\\n  → User note: \${s.userComment.trim()}\`;
      }
      prompt += '\\n\\n';
    }
  }

  // Additional feedback from non-approved items with comments
  // Rejected items listed for context only
}
\`\`\`

## Styling highlights

\`\`\`css
.doc-line.has-suggestion {
  border-left: 3px solid #bf8700;  /* amber for pending */
  background: rgba(191, 135, 0, 0.08);
}

.doc-line.approved {
  border-left-color: #1a7f37;  /* green */
  background: rgba(26, 127, 55, 0.08);
}

.doc-line.rejected {
  border-left-color: #cf222e;  /* red */
  background: rgba(207, 34, 46, 0.08);
  opacity: 0.6;
}
\`\`\`

## Pre-populating suggestions

When building a critique playground for a specific document:

1. Read the document content
2. Analyze and generate suggestions with:
   - Specific line references
   - Clear, actionable suggestion text
   - Category tags (clarity, completeness, performance, accessibility, ux)
3. Embed both the document content and suggestions array in the HTML

## Example use cases

- SKILL.md review (skill definition quality, completeness, clarity)
- README critique (documentation quality, missing sections, unclear explanations)
- Spec review (requirements clarity, missing edge cases, ambiguity)
- Proposal feedback (structure, argumentation, missing context)
- Code comment review (docstring quality, inline comment usefulness)\n`;

const interactive = `# Standalone tools and explanations

Make the key relationship visible before interaction. Keep a valid starting state. Bind controls to one calculation, name units and ranges, and update all dependent output together. Provide a reset for exploration. Put results close to the controls on a phone. Validate actual user input, distinguish empty from zero and prevent division by zero. Use labeled native controls and visible focus. Never depend on hover, a keyboard shortcut or dragging alone.

## Example · compare trip length against a fixed budget

\`\`\`html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Trip budget</title>
<style>
body{max-width:30rem;margin:2rem auto;padding:0 1rem;font:1rem/1.5 system-ui;color:#192d4c;background:white}
output{display:block;font-size:1.5rem;font-weight:600;margin:1rem 0}
input,button{min-height:44px;accent-color:#174c97;font:inherit}
input{width:100%;margin:0}button{padding:0 1rem}
</style></head>
<body>
<main><h1>How long can I stay?</h1><p>Budget $500 · $70 per day</p>
<label for="days">Days · 1 to 14</label><input id="days" type="range" min="1" max="14" value="5">
<output id="estimate" for="days" aria-live="polite"></output>
<button id="reset" type="button">Reset</button></main>
<script>
const days = document.querySelector('#days');
function update() {
  const cost = Number(days.value) * 70;
  const left = 500 - cost;
  const units = days.value === '1' ? ' day' : ' days';
  document.querySelector('#estimate').textContent = days.value + units + ' · $' + cost +
    (left < 0 ? ' · $' + -left + ' over budget' : ' · $' + left + ' left');
}
days.addEventListener('input',update);
document.querySelector('#reset').addEventListener('click',() => {
  days.value = days.defaultValue;
  update();
});
update();
</script></body></html>
\`\`\`

Check initial, boundary and reset values. Keep controls honest about local state. A mock submit, cloud sync, file upload or payment must never masquerade as a completed action.\n`;

const presentation = `# HTML presentations

Use this format for an explicitly requested web deck. For a native editable PowerPoint file use the Office tools. Plan one claim and its evidence per page. Vary visual rhythm with a cover, examples, comparisons and decisions as the story warrants. Keep every page in the document in reading order with the outermost data-slide attribute. Reserve the slide class for actual slides. Keep the full content present before any tap.

## Example · vertical reading on phones and 16:9 at the capture width

\`\`\`html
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
\`\`\`

The share panel captures a fresh copy at 1280 CSS pixels wide. Aim at 1280 × 720 per slide there. Split dense content at meaning boundaries. Avoid clipping, fixed overlays, nested scrolling, hidden-by-default content and slides that require animation to become visible. Exported PPT slides are images.\n`;

const delivery = `# Publishing and revision

Use an authorized workspace-relative path or a plain filename at the file-library root when there is no workspace. For an edit read the current file, use its file_entry_id with edit_file, and group related replacements. Use exact source text for files over 1 MiB or when replacing all matches. After a conflict read the latest version. Keep sections easy to target with stable, meaningful identifiers and line breaks.

Count UTF-8 bytes, including inline data, with room for generated file metadata. A direct write and a full in-app preview each support up to 1 MiB. A staged file may save successfully up to 5 MiB yet show only truncated source. Keep required content. Reduce repeated markup or unused media first. Explain any remaining preview limit.

If one write fits, use it. For a long new file when segmented writes are available, start write_file with mode part and part 1. Split between complete sections, preserve separators, reuse the returned filename and nextPart. Each part is at most 512 KiB. Only finish publishes. Use status with empty content for an uncertain staged receipt. After an interrupted finish check for an existing file before retrying. Never publish a second copy to verify the first.

Confirm fileEntryId, filename, size and revision. Inspect only the ranges needed for any unresolved check. Verify script references, event targets, data totals, closing tags and the requested interactions. If rendering is available and authorized, check a narrow phone and a wide layout, a changed value, reset and offline behavior. Otherwise report only source checks.

Sharing the original preserves the file. Image and slide conversion reload saved defaults at a width of 1280 CSS pixels, without transient filter or input state. Keep content in document flow and choose a useful default view. Use data-slide only for intentional slide boundaries.\n`;

export function cherryHtmlFiles(): SkillPackageFiles {
  const encoder = new TextEncoder();
  return new Map([
    ['SKILL.md', encoder.encode(entry)],
    ['LICENSE.txt', encoder.encode(ANTHROPIC_SKILL_LICENSE)],
    ['references/visual-design.md', encoder.encode(visual)],
    ['references/dashboard.md', encoder.encode(dashboard)],
    ['references/dashboard-charts.md', encoder.encode(dashboardCharts)],
    ['references/dashboard-filters.md', encoder.encode(dashboardFilters)],
    ['references/dashboard-styles.md', encoder.encode(dashboardStyles)],
    ['references/playground.md', encoder.encode(playground)],
    ['templates/code-map.md', encoder.encode(codeMap)],
    ['templates/concept-map.md', encoder.encode(conceptMap)],
    ['templates/data-explorer.md', encoder.encode(dataExplorer)],
    ['templates/design-playground.md', encoder.encode(designPlayground)],
    ['templates/diff-review.md', encoder.encode(diffReview)],
    ['templates/document-critique.md', encoder.encode(documentCritique)],
    ['references/interactive.md', encoder.encode(interactive)],
    ['references/presentation.md', encoder.encode(presentation)],
    ['references/delivery.md', encoder.encode(delivery)],
  ]);
}
