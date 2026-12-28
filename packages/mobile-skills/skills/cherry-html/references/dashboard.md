<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted tool calls, runtime and file delivery.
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

**If data is pasted, attached, or in the workspace:**
1. Parse and clean the data (for large local CSV, TSV, JSONL, JSON, XLSX or SQLite files, load `query_data` via `tool_search` to filter and pre-aggregate locally).
2. Compare `rows.length` against `total` and `matched` (`query_data` defaults to 20 rows and caps at 100) so any Top-N subset is clearly labeled and never presented as complete data.
3. Embed the verified results as JSON in the dashboard.

**If working from a description without data:**
1. Create a realistic sample dataset matching the described schema
2. Note in the dashboard that it uses sample data
3. Provide instructions for swapping in real data

### 3. Design the Dashboard Layout

Follow a standard dashboard layout pattern:

```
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
```

**Adapt the layout to the content:**
- 2-4 KPI cards at the top for headline numbers
- 1-3 charts in the middle section for trends and breakdowns
- Optional detail table at the bottom for drill-down data
- Filters in the header or sidebar depending on complexity

### 4. Build the HTML Dashboard

Generate a single self-contained HTML file. For the base template, KPI cards and chart patterns, use `read_skill_file` with this `skill_id` and `references/dashboard-charts.md`. For the original responsive CSS see `references/dashboard-styles.md`. The file includes:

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

Read `references/dashboard-filters.md` for dropdown filters, date range filters, combined filter logic and sortable tables. See `references/dashboard-charts.md` for updating charts after a filter change.

### 7. Save and Check

1. Save the dashboard as an HTML file with a descriptive name (e.g., `sales_dashboard.html`) using `write_file`.
2. Verify the saved receipt. For a long file, follow `references/delivery.md`.
3. Check the rendering if supported. State which checks were actually run.
4. Provide instructions for updating data or customizing

Define the unit, time window, grouping, inclusion rules and missing values before computing. Preserve conflicts and explain exclusions. Keep averages and peaks distinct. For a large input, use available computation tools to aggregate verified rows before writing. Include only the data needed for the requested interaction. Never hide required records to save space. For embedded JSON escape literal < characters as \u003c so a data value cannot end the script element.

Drive every changing headline, chart and detail row from the same filtered data. Label units, show active filters and give an empty state distinct from a total of zero. Test that subtotals reconcile, switching back restores totals, and selecting one group does not leave another group's narrative.

## Example · linked summary and monthly bars

```html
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
```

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

```javascript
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
```

### Chart Performance

- Limit line charts to <500 data points per series (downsample if needed)
- Limit bar charts to <50 categories
- For scatter plots, cap at 1,000 points (use sampling for larger datasets)
- Disable animations for dashboards with many charts: `animation: false` in Chart.js options
- Use `Chart.update('none')` instead of `Chart.update()` for filter-triggered updates

### DOM Performance

- Limit data tables to 100-200 visible rows. Add pagination for more.
- Use `requestAnimationFrame` for coordinated chart updates
- Avoid rebuilding the entire DOM on filter change -- update only changed elements

```javascript
// Efficient table pagination
function renderTablePage(data, page, pageSize = 50) {
    const start = page * pageSize;
    const end = Math.min(start + pageSize, data.length);
    const pageData = data.slice(start, end);
    // Render only pageData
    // Show pagination controls: "Showing 1-50 of 2,340"
}
```

## Examples

```
Create a monthly sales HTML dashboard with revenue trend, top products, and regional breakdown. Data is in the orders table.
```

```
Here's our support ticket data [pastes CSV]. Build an HTML dashboard showing volume by priority, response time trends, and resolution rates.
```

```
Create a template executive HTML dashboard for a SaaS company showing MRR, churn, new customers, and NPS. Use sample data.
```

## Tips

- Dashboards are fully self-contained HTML files -- share them with anyone by sending the file
- For real-time dashboards, consider connecting to a BI tool instead. These dashboards are point-in-time snapshots
- Request "dark mode" or "presentation mode" for different styling
- You can request a specific color scheme to match your brand
