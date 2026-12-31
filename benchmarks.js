const benchmarkFile = 'data/benchmark-results.json?v=ipi1dec';

function rankingValue(benchmark, model) {
  const values = model.benchmark_values?.[benchmark.id];
  if (!values || typeof values !== 'object') return null;
  const nums = (benchmark.metrics || []).map(metric => values[metric]).filter(Number.isFinite);
  if (!nums.length) return null;
  return nums.reduce((sum, value) => sum + value, 0) / nums.length;
}

function competitionRanks(scored) {
  const sorted = [...scored].sort((a, b) => b.value - a.value);
  const ranks = new Map();
  sorted.forEach((item, index) => {
    const previous = sorted[index - 1];
    const rank = previous && Math.abs(previous.value - item.value) < 1e-9 ? ranks.get(previous.model.name) : index + 1;
    ranks.set(item.model.name, rank);
  });
  return ranks;
}

function modelAssetPath(path) {
  return path ? path.replace(/^(?:\.\.\/)+/, '') : '';
}

function modelLogo(model) {
  if (model.logo) return `<img class="ranking-logo" src="${modelAssetPath(model.logo)}" alt="" aria-hidden="true">`;
  const badge = model.badge || model.short || model.name.slice(0, 5).toUpperCase();
  return `<span class="ranking-monogram" aria-hidden="true">${badge}</span>`;
}

function renderRanking(data, groupId, tableId, buttonId) {
  const group = data.groups.find(item => item.id === groupId);
  const table = document.getElementById(tableId);
  const button = document.getElementById(buttonId);
  if (!group || !table || !button) return;

  const benchmarks = group.benchmarks.map(id => data.benchmarks.find(item => item.id === id)).filter(Boolean);
  const excluded = new Set([...(data.excluded || []), ...(data.ranking_policy?.excluded_models || [])]);
  const models = data.models.filter(model => !excluded.has(model.name) && !model.ranking_excluded);
  const rankMaps = new Map();
  const valueMaps = new Map();

  benchmarks.forEach(benchmark => {
    const scored = models.map(model => ({ model, value: rankingValue(benchmark, model) })).filter(item => item.value !== null);
    rankMaps.set(benchmark.id, competitionRanks(scored));
    valueMaps.set(benchmark.id, new Map(scored.map(item => [item.model.name, item.value])));
  });

  const rows = models.map(model => {
    const cells = benchmarks.map(benchmark => ({
      rank: rankMaps.get(benchmark.id).get(model.name) || null,
      value: valueMaps.get(benchmark.id).get(model.name) ?? null
    }));
    const covered = cells.filter(cell => cell.rank !== null);
    const average = covered.length ? covered.reduce((sum, cell) => sum + cell.rank, 0) / covered.length : null;
    return { model, cells, covered: covered.length, average };
  }).filter(row => row.covered > 0);

  rows.sort((a, b) => a.average - b.average || b.covered - a.covered || a.model.name.localeCompare(b.model.name));
  const visibleRows = Number(data.ranking_policy?.default_visible_rows || 7);
  const headings = benchmarks.map(benchmark =>
    `<th scope="col">${benchmark.title.replace('InteractionBench', 'Interaction<wbr>Bench')}</th>`
  ).join('');
  const header = `<thead><tr><th scope="col">Rank</th><th scope="col">Model</th><th scope="col" class="size-cell">Size</th>${headings}<th scope="col">Avg. rank</th><th scope="col">Coverage</th></tr></thead>`;
  const body = rows.map((row, index) => {
    const rank = index + 1;
    const cells = row.cells.map((cell, column) => {
      if (cell.rank === null) return '<td class="rank-missing">—</td>';
      // Two one-decimal scores can average to a half-tenth (38.95 vs 39.00).
      const benchmark = benchmarks[column];
      const value = cell.value.toFixed(benchmark.score_decimals ?? (benchmark.metrics.length > 1 ? 2 : 1));
      return `<td title="Rank ${cell.rank} · Score ${value}"><span class="rank-pill ${cell.rank === 1 ? 'rank-first' : ''}">${cell.rank}</span><small>${value}</small></td>`;
    }).join('');
    return `<tr class="${index >= visibleRows ? 'ranking-hidden' : ''}"><td class="overall-rank">${rank}</td><td class="model-cell"><div>${modelLogo(row.model)}<span>${row.model.table_name || row.model.name}</span></div></td><td class="size-cell">${row.model.size || '—'}</td>${cells}<td class="average-rank">${row.average.toFixed(1)}</td><td>${row.covered}/${benchmarks.length}</td></tr>`;
  }).join('');
  table.innerHTML = `${header}<tbody>${body}</tbody>`;

  if (rows.length > visibleRows) {
    button.hidden = false;
    const expandLabel = `Show all ${rows.length} models`;
    button.textContent = expandLabel;
    button.setAttribute('aria-expanded', 'false');
    button.onclick = () => {
      const expanded = table.classList.toggle('expanded');
      button.setAttribute('aria-expanded', String(expanded));
      button.textContent = expanded ? `Show top ${visibleRows}` : expandLabel;
      if (!expanded && table.getBoundingClientRect().top < 70) {
        table.closest('.performance-group').scrollIntoView({
          block: 'start', behavior: reduceMotion.matches ? 'instant' : 'smooth'
        });
      }
    };
  } else {
    button.hidden = true;
  }
}

function benchmarkScoredCount(data, benchmark) {
  return data.models.filter(model => {
    if (data.excluded?.includes(model.name)) return false;
    return rankingValue(benchmark, model) !== null;
  }).length;
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function setupChartScroll(chart) {
  const viewport = chart.closest('.chart-scroll');
  if (!viewport) return () => {};
  const link = chart.closest('.chart-link');
  const nav = viewport.parentElement.querySelector('.chart-nav');
  const [previous, next] = nav.querySelectorAll('button');
  let start = null;
  let dragged = false;

  function updateControls() {
    const max = viewport.scrollWidth - viewport.clientWidth;
    nav.hidden = !viewport.classList.contains('is-paired') || max <= 1;
    previous.disabled = viewport.scrollLeft <= 1;
    next.disabled = viewport.scrollLeft >= max - 1;
  }
  for (const [button, direction] of [[previous, -1], [next, 1]]) {
    button.addEventListener('click', () => viewport.scrollBy({
      left: direction * viewport.clientWidth * .8,
      behavior: reduceMotion.matches ? 'instant' : 'smooth'
    }));
  }
  viewport.addEventListener('scroll', updateControls, { passive: true });
  chart.addEventListener('load', updateControls);
  new ResizeObserver(updateControls).observe(viewport);

  // Touch and trackpads use native scrolling. Mouse clicks still open the SVG.
  link.addEventListener('pointerdown', event => {
    dragged = false;
    if (event.pointerType !== 'mouse' || event.button !== 0 || nav.hidden) return;
    start = { x: event.clientX, left: viewport.scrollLeft, id: event.pointerId };
    link.setPointerCapture(event.pointerId);
  });
  link.addEventListener('pointermove', event => {
    if (event.pointerId !== start?.id) return;
    const dx = event.clientX - start.x;
    if (!dragged && Math.abs(dx) < 5) return;
    dragged = true;
    link.classList.add('is-dragging');
    viewport.scrollLeft = start.left - dx;
  });
  link.addEventListener('lostpointercapture', () => {
    start = null;
    link.classList.remove('is-dragging');
  });
  link.addEventListener('click', event => {
    if (dragged && event.detail) event.preventDefault();
    dragged = false;
  });

  return paired => {
    viewport.classList.toggle('is-paired', paired);
    viewport.tabIndex = paired ? 0 : -1;
    viewport.scrollLeft = 0;
    updateControls();
  };
}

function setupPerformanceGroup(data, config) {
  const group = data.groups.find(item => item.id === config.groupId);
  const tabs = document.getElementById(config.tabsId);
  const summary = document.getElementById(config.summaryId);
  const chartView = document.getElementById(config.chartViewId);
  const title = document.getElementById(config.titleId);
  const count = document.getElementById(config.countId);
  const chart = document.getElementById(config.chartId);
  const sortControls = document.getElementById(config.sortId);
  if (!group || !tabs || !summary || !chartView || !title || !count || !chart || !sortControls) return;

  const benchmarks = group.benchmarks.map(id => data.benchmarks.find(item => item.id === id)).filter(Boolean);
  const views = [{ id: 'summary', title: 'Overview' }, ...benchmarks.map(item => ({ id: item.id, title: item.tab_title || item.title }))];
  const activeSort = {};
  const resetScroll = setupChartScroll(chart);
  let activeView = 'summary';
  let chartRequest = 0;
  let chartPreloader = null;

  tabs.innerHTML = views.map(view => `<button class="performance-tab" type="button" role="tab" aria-controls="${view.id === 'summary' ? summary.id : chartView.id}" data-view="${view.id}">${view.title}</button>`).join('');
  const tabButtons = [...tabs.querySelectorAll('.performance-tab')];
  tabButtons.forEach((button, index) => {
    button.addEventListener('click', () => setView(button.dataset.view));
    button.addEventListener('keydown', event => {
      const positions = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: views.length - 1 };
      if (!(event.key in positions)) return;
      event.preventDefault();
      const target = tabButtons[(positions[event.key] + views.length) % views.length];
      target.focus();
      target.click();
    });
  });
  chart.addEventListener('load', () => {
    if (!reduceMotion.matches && activeView !== 'summary') {
      chart.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
    }
  });

  function renderChart(item) {
    const options = item.sort_options || [];
    const selectedSort = activeSort[item.id] || item.sort_metric;
    const request = ++chartRequest;
    const note = item.chart_note ? ` · ${item.chart_note}` : '';
    const total = benchmarkScoredCount(data, item);
    const human = data.models.some(model => model.name === 'Human reference' && rankingValue(item, model) !== null);
    const selectedOption = options.find(option => option.metric === selectedSort);
    const suffix = selectedOption?.suffix || '';
    const src = `charts/benchmarks/${item.id}${suffix}.svg?v=fc0b21e`;
    const chartLink = chart.closest('.chart-link');
    const chartTitle = item.chart_title || item.title;
    title.textContent = chartTitle;
    count.textContent = human ? `${total - 1} models + human reference${note}` : `${total} models${note}`;
    chartLink.href = src;
    chartLink.classList.add('is-loading');
    chartLink.setAttribute('aria-busy', 'true');
    chart.alt = `Loading ${chartTitle} chart`;
    resetScroll(item.metrics.length > 1);

    if (chartPreloader) {
      chartPreloader.onload = null;
      chartPreloader.onerror = null;
    }
    const preloader = new Image();
    chartPreloader = preloader;
    const finish = ok => {
      if (request !== chartRequest) return;
      chart.src = src;
      chart.alt = `${chartTitle} scores${selectedOption ? ` sorted by ${selectedOption.label}` : ''}. Open full-size chart in a new tab.`;
      chartLink.classList.remove('is-loading');
      chartLink.removeAttribute('aria-busy');
      if (!ok) chart.alt = `${chartTitle} chart could not be preloaded. Open full-size chart in a new tab.`;
    };
    preloader.onload = () => finish(true);
    preloader.onerror = () => finish(false);
    preloader.src = src;

    if (options.length > 1) {
      sortControls.innerHTML = '<span>Sort by</span>' + options.map(option => `<button class="benchmark-sort-tab ${option.metric === selectedSort ? 'active' : ''}" type="button" aria-pressed="${option.metric === selectedSort}" data-sort-metric="${option.metric}">${option.label}</button>`).join('');
      sortControls.querySelectorAll('.benchmark-sort-tab').forEach(button => button.addEventListener('click', () => {
        if (selectedSort === button.dataset.sortMetric) return;
        activeSort[item.id] = button.dataset.sortMetric;
        renderChart(item);
        sortControls.querySelector('.active').focus({ preventScroll: true });
      }));
    } else {
      sortControls.innerHTML = '';
    }
  }

  function setView(viewId) {
    if (!views.some(view => view.id === viewId)) return;
    activeView = viewId;
    summary.classList.toggle('is-active', viewId === 'summary');
    chartView.classList.toggle('is-active', viewId !== 'summary');
    tabButtons.forEach(button => {
      const active = button.dataset.view === activeView;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    if (viewId !== 'summary') renderChart(benchmarks.find(item => item.id === viewId));
  }

  renderRanking(data, config.groupId, config.tableId, config.buttonId);
  setView('summary');
}

fetch(benchmarkFile)
  .then(response => response.json())
  .then(data => {
    const ipiNote = data.benchmarks.find(item => item.id === 'ipibench')?.homepage_note;
    if (ipiNote) document.getElementById('ipibench-note').textContent = ipiNote;
    setupPerformanceGroup(data, {
      groupId: 'proactive',
      tabsId: 'proactive-performance-tabs',
      summaryId: 'proactive-performance-summary',
      chartViewId: 'proactive-performance-chart',
      titleId: 'proactive-benchmark-title',
      countId: 'proactive-benchmark-count',
      chartId: 'proactive-benchmark-chart',
      sortId: 'proactive-benchmark-sort',
      tableId: 'proactive-ranking-table',
      buttonId: 'proactive-ranking-more'
    });
    setupPerformanceGroup(data, {
      groupId: 'perception_memory',
      tabsId: 'perception-performance-tabs',
      summaryId: 'perception-performance-summary',
      chartViewId: 'perception-performance-chart',
      titleId: 'perception-benchmark-title',
      countId: 'perception-benchmark-count',
      chartId: 'perception-benchmark-chart',
      sortId: 'perception-benchmark-sort',
      tableId: 'perception-ranking-table',
      buttonId: 'perception-ranking-more'
    });
  })
  .catch(error => console.error('Could not load performance data', error));
