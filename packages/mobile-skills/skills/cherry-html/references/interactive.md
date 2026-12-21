# Standalone tools and explanations

Make the key relationship visible before interaction. Keep a valid starting state. Bind controls to one calculation, name units and ranges, and update all dependent output together. Provide a reset for exploration. Put results close to the controls on a phone. Validate actual user input, distinguish empty from zero and prevent division by zero. Use labeled native controls and visible focus. Never depend on hover, a keyboard shortcut or dragging alone.

## Example · compare trip length against a fixed budget

```html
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
```

Check initial, boundary and reset values. Keep controls honest about local state. A mock submit, cloud sync, file upload or payment must never masquerade as a completed action.
