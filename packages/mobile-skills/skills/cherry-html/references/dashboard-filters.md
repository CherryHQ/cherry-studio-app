<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted offline packaging, inclusive report dates, text-safe table cells and per-table sorting.
https://github.com/anthropics/knowledge-work-plugins/blob/f25a35d97b8f776bae5361a19172c4d23b7694d6/data/skills/build-dashboard/SKILL.md -->

## Filter and Interactivity Implementation

### Dropdown Filter

```html
<div class="filter-group">
    <label for="filter-region">Region</label>
    <select id="filter-region" onchange="dashboard.applyFilters()">
        <option value="all">All Regions</option>
    </select>
</div>
```

```javascript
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
```

### Date Range Filter

```html
<div class="filter-group">
    <label>Date Range</label>
    <input type="date" id="filter-date-start" onchange="dashboard.applyFilters()">
    <span>to</span>
    <input type="date" id="filter-date-end" onchange="dashboard.applyFilters()">
</div>
```

```javascript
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
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
        const midnight = new Date(date);
        if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
        if (value === date) return date;
        const stamp = value.replace(' ', 'T');
        if (stamp[10] !== 'T') return null;
        const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(stamp);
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
```

### Combined Filter Logic

```javascript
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
```

### Sortable Table

```javascript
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
```
