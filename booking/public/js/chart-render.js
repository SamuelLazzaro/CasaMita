/*
 * chart-render.js — draws the charts of the Statistics section inside the
 * static <figure class="chart"> blocks of admin.html (SVG frame, tooltip
 * and data table are in the markup; here only the data-driven marks). Two
 * forms, one procedure:
 *
 *   columns → stacked columns, one per slot (the revenue chart)
 *   lines   → one line per series with end markers (the rooms chart)
 *
 * Width (owner's decision): the chart is drawn in real pixels, never
 * scaled, so text keeps its size on every screen. It fills the width of
 * its scroll box, and a slot is never narrower than SLOT_MIN_WIDTH: the 31
 * slots of a month overflow a phone and scroll sideways, the 12 of a year
 * and the 7 of a week always fit and share the whole width. A resize (a
 * phone turned, a window dragged) redraws the chart at the new width.
 *
 * The y axis is scaled on the data on screen (owner's decision): the top
 * is the "nice" ceiling of the biggest value, so hiding a series rescales
 * the chart. Marks follow the house style of the dataviz method: thin
 * columns (24px at most, rounded data-end, square baseline), a 2px gap in
 * the surface colour between stacked segments, 2px lines with 8px ringed
 * markers, hairline grid, text in the text colours (never the series
 * colour). Every slot carries an invisible hit area the pointer or the
 * keyboard lands on: it highlights the slot and fills the tooltip with the
 * values of every series there. The table under the chart carries the same
 * numbers for screen readers and for anyone who wants the figures.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/* Drawing area, in pixels. The left margin holds the y axis figures and
   follows the widest of them (see layoutOf), so a short axis ("0", "1")
   gives the plot the width it does not need. */
const HEIGHT = 260;
const MARGIN = { top: 16, right: 12, bottom: 28 };
const TICK_GAP = 8;
const TICK_PADDING = 4;
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;
const PLOT_BOTTOM = MARGIN.top + PLOT_HEIGHT;

/** @type {number} narrowest slot, px: the width of a day of the month view on a phone */
const SLOT_MIN_WIDTH = 19;

/*
 * X labels on narrow slots: a label that does not fit its slot (estimated
 * from its length at the 11px font) is split on its space over two lines
 * ("lun" over "12"); labels without a space that still do not fit are
 * drawn every other slot, the tooltip and the table naming the rest.
 */
const LABEL_CHAR_WIDTH = 6.2;
const LABEL_GAP = 4;
const LABEL_LINE_HEIGHT = 12;

/** @type {number} px between the centre of the hovered slot and the tooltip */
const TOOLTIP_OFFSET = 10;

/** Mark specs. */
const COLUMN_MAX_WIDTH = 24;
const COLUMN_SLOT_SHARE = 0.6;
const COLUMN_RADIUS = 4;
const STACK_GAP = 2;
const MARKER_RADIUS = 4;

/**
 * @typedef {object} Series
 * @property {string} key - stable identifier (a room type name, 'paid', 'due')
 * @property {string} name - label shown in tooltip and table
 * @property {string} color - any CSS colour, var() included
 * @property {number[]} values - one per bucket
 */

/**
 * @typedef {object} ChartSpec
 * @property {string[]} labels - x labels, one per bucket
 * @property {string[]} [longLabels] - tooltip and table titles, one per bucket (labels by default)
 * @property {number} slots - slots laid out on the x axis (>= labels.length)
 * @property {Series[]} series
 * @property {{top: number, step: number}} scale - y axis, from niceScale()
 * @property {(value: number) => string} formatValue - tooltip and table figures
 * @property {(value: number) => string} formatTick - y axis figures
 * @property {string} bucketHeader - first column of the table
 */

/**
 * @typedef {object} Layout - horizontal geometry of one render, px
 * @property {number} width - of the whole SVG
 * @property {number} left - where the plot starts (the y axis figures sit before it)
 * @property {number} slotWidth
 */

/** @type {WeakMap<HTMLElement, {spec: ChartSpec, form: 'columns'|'lines', width: number}>} what every figure last drew, for the redraw on resize */
const g_lastRender = new WeakMap();

/** @type {WeakSet<HTMLElement>} figures already watched for resizes */
const g_observed = new WeakSet();

/**
 * @param {string} name
 * @param {Record<string, string|number>} attributes
 * @returns {SVGElement}
 */
function svgElement(name, attributes) {
    const element = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    return element;
}

/**
 * The width of the chart: the scroll box of the figure, or more when the
 * slots need it. A figure that is not on screen (hidden section) measures
 * zero and gets the minimum; the resize observer redraws it once it shows.
 * @param {HTMLElement} figure
 * @param {ChartSpec} spec
 * @returns {Layout}
 */
function layoutOf(figure, spec) {
    const available = figure.querySelector('.chart-scroll').clientWidth;
    const tickCount = Math.round(spec.scale.top / spec.scale.step);
    const widestTick = Math.max(...Array.from({ length: tickCount + 1 }, (_, tick) => spec.formatTick(tick * spec.scale.step).length));
    const left = TICK_PADDING + widestTick * LABEL_CHAR_WIDTH + TICK_GAP;
    const margins = left + MARGIN.right;
    const width = Math.max(available, margins + spec.slots * SLOT_MIN_WIDTH);
    return { width, left, slotWidth: (width - margins) / spec.slots };
}

/**
 * @param {Layout} layout
 * @param {number} index - slot index
 * @returns {number} x of the centre of the slot
 */
function slotCentre(layout, index) {
    return layout.left + layout.slotWidth * index + layout.slotWidth / 2;
}

/**
 * @param {ChartSpec} spec
 * @param {number} value
 * @returns {number} y of a value on the plot
 */
function yOf(spec, value) {
    return PLOT_BOTTOM - (value / spec.scale.top) * PLOT_HEIGHT;
}

/**
 * Path of a column segment: square at the bottom, with rounded top corners
 * when it is the top of the stack and tall enough to show them.
 * @param {number} x - left edge
 * @param {number} top - y of the top edge
 * @param {number} width
 * @param {number} height
 * @param {boolean} rounded
 * @returns {string} the `d` attribute
 */
function segmentPath(x, top, width, height, rounded) {
    const radius = rounded ? Math.min(COLUMN_RADIUS, height, width / 2) : 0;
    const bottom = top + height;
    if (radius === 0) return `M${x} ${bottom} V${top} H${x + width} V${bottom} Z`;
    return `M${x} ${bottom} V${top + radius} A${radius} ${radius} 0 0 1 ${x + radius} ${top} H${x + width - radius} A${radius} ${radius} 0 0 1 ${x + width} ${top + radius} V${bottom} Z`;
}

/**
 * @param {string} text
 * @param {number} slotWidth
 * @returns {boolean} true when the text fits the slot with some air around it
 */
function labelFits(text, slotWidth) {
    return text.length * LABEL_CHAR_WIDTH + LABEL_GAP <= slotWidth;
}

/**
 * @param {string[]} labels
 * @param {number} slotWidth
 * @returns {'single'|'stacked'|'sparse'} how the x labels are laid out
 */
function labelMode(labels, slotWidth) {
    if (labels.every((label) => labelFits(label, slotWidth))) return 'single';
    const stackable = labels.every((label) => label.includes(' ') && label.split(' ').every((part) => labelFits(part, slotWidth)));
    return stackable ? 'stacked' : 'sparse';
}

/**
 * Sizes the SVG and its wrapper to the layout (1 unit = 1px), then draws
 * grid, y axis figures and x labels, shared by both forms.
 * @param {HTMLElement} figure
 * @param {ChartSpec} spec
 * @param {Layout} layout
 * @returns {SVGSVGElement}
 */
function drawFrame(figure, spec, layout) {
    const svg = figure.querySelector('.chart-svg');
    const plot = figure.querySelector('.chart-plot');
    const mode = labelMode(spec.labels, layout.slotWidth);
    // Two-line labels need one more line under the plot; the plot itself keeps its height.
    const height = mode === 'stacked' ? HEIGHT + LABEL_LINE_HEIGHT : HEIGHT;
    svg.setAttribute('viewBox', `0 0 ${layout.width} ${height}`);
    svg.setAttribute('width', String(layout.width));
    svg.setAttribute('height', String(height));
    plot.style.width = `${layout.width}px`;
    const grid = svg.querySelector('.chart-grid');
    const axisY = svg.querySelector('.chart-axis-y');
    const axisX = svg.querySelector('.chart-axis-x');
    grid.replaceChildren();
    axisY.replaceChildren();
    axisX.replaceChildren();
    // Floating point steps (0.2, 0.5) accumulate: count the ticks instead of adding the step.
    const tickCount = Math.round(spec.scale.top / spec.scale.step);
    for (let tick = 0; tick <= tickCount; tick += 1) {
        const value = tick * spec.scale.step;
        const y = yOf(spec, value);
        grid.append(svgElement('line', { x1: layout.left, x2: layout.width - MARGIN.right, y1: y, y2: y, class: tick === 0 ? 'chart-baseline' : 'chart-gridline' }));
        const label = svgElement('text', { x: layout.left - TICK_GAP, y, class: 'chart-tick', 'text-anchor': 'end', 'dominant-baseline': 'middle' });
        label.textContent = spec.formatTick(value);
        axisY.append(label);
    }
    spec.labels.forEach((text, index) => {
        if (mode === 'sparse' && index % 2 === 1) return;
        const x = slotCentre(layout, index);
        const label = svgElement('text', { x, y: HEIGHT - 8, class: 'chart-label', 'text-anchor': 'middle' });
        if (mode === 'stacked') {
            const [first, ...rest] = text.split(' ');
            const firstLine = svgElement('tspan', { x, dy: 0 });
            firstLine.textContent = first;
            const secondLine = svgElement('tspan', { x, dy: LABEL_LINE_HEIGHT });
            secondLine.textContent = rest.join(' ');
            label.append(firstLine, secondLine);
        } else {
            label.textContent = text;
        }
        axisX.append(label);
    });
    return svg;
}

/**
 * The invisible hit areas, one per bucket, driving the highlight and the
 * tooltip; keyboard users reach them with Tab and read the same text as the
 * tooltip through their aria-label.
 * @param {HTMLElement} figure
 * @param {ChartSpec} spec
 * @param {Layout} layout
 * @returns {void}
 */
function drawHits(figure, spec, layout) {
    const svg = figure.querySelector('.chart-svg');
    const hits = svg.querySelector('.chart-hits');
    const highlight = svg.querySelector('.chart-highlight');
    const tooltip = figure.querySelector('.chart-tooltip');
    const tooltipTitle = tooltip.querySelector('.chart-tooltip-title');
    const tooltipRows = tooltip.querySelector('.chart-tooltip-rows');
    hits.replaceChildren();
    highlight.setAttribute('width', '0');
    tooltip.hidden = true;
    const longLabels = spec.longLabels ?? spec.labels;

    /**
     * @param {number} index
     * @returns {string} the sentence the hit area reads out
     */
    const describe = (index) => `${longLabels[index]}: ${spec.series.map((series) => `${series.name} ${spec.formatValue(series.values[index])}`).join(', ')}`;

    const show = (index) => {
        const left = layout.left + layout.slotWidth * index;
        highlight.setAttribute('x', String(left));
        highlight.setAttribute('width', String(layout.slotWidth));
        tooltipTitle.textContent = longLabels[index];
        tooltipRows.replaceChildren(...spec.series.map((series) => {
            const row = document.createElement('li');
            const key = document.createElement('span');
            key.className = 'chart-tooltip-key';
            key.style.setProperty('--series-color', series.color);
            const value = document.createElement('strong');
            value.textContent = spec.formatValue(series.values[index]);
            const name = document.createElement('span');
            name.textContent = series.name;
            row.append(key, value, name);
            return row;
        }));
        // The tooltip sits to the right of the slot, or to its left when there
        // is no room, and never past the edges of the chart: what sticks out
        // would widen the scroll box and bring a scrollbar on a phone.
        tooltip.hidden = false;
        const centre = slotCentre(layout, index);
        const tooltipWidth = tooltip.offsetWidth;
        let tooltipLeft = centre + TOOLTIP_OFFSET;
        if (tooltipLeft + tooltipWidth > layout.width) tooltipLeft = centre - TOOLTIP_OFFSET - tooltipWidth;
        tooltip.style.setProperty('--tooltip-left', `${Math.max(0, tooltipLeft)}px`);
    };
    const hide = () => {
        highlight.setAttribute('width', '0');
        tooltip.hidden = true;
    };

    spec.labels.forEach((_, index) => {
        const hit = svgElement('rect', { x: layout.left + layout.slotWidth * index, y: MARGIN.top, width: layout.slotWidth, height: PLOT_HEIGHT, class: 'chart-hit', tabindex: 0, role: 'img', 'aria-label': describe(index) });
        hit.addEventListener('pointerenter', () => show(index));
        hit.addEventListener('focus', () => show(index));
        hit.addEventListener('blur', hide);
        hits.append(hit);
    });
    // Assigned, not added: a redraw must not stack a second listener on the same group.
    hits.onpointerleave = hide;
}

/**
 * The table twin of the chart: one column per series, one row per bucket.
 * @param {HTMLElement} figure
 * @param {ChartSpec} spec
 * @returns {void}
 */
function drawTable(figure, spec) {
    const headerRow = figure.querySelector('.chart-table thead tr');
    const body = figure.querySelector('.chart-table tbody');
    const longLabels = spec.longLabels ?? spec.labels;
    headerRow.replaceChildren(...[spec.bucketHeader, ...spec.series.map((series) => series.name)].map((text) => {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.textContent = text;
        return cell;
    }));
    body.replaceChildren(...spec.labels.map((_, index) => {
        const row = document.createElement('tr');
        const head = document.createElement('th');
        head.scope = 'row';
        head.textContent = longLabels[index];
        row.append(head);
        for (const series of spec.series) {
            const cell = document.createElement('td');
            cell.textContent = spec.formatValue(series.values[index]);
            row.append(cell);
        }
        return row;
    }));
}

/**
 * Stacked columns: the series stack bottom-up in the given order; the
 * column of the biggest total carries its figure on the cap (the only
 * direct label: the others live in tooltip and table).
 * @param {HTMLElement} figure
 * @param {ChartSpec} spec
 * @param {Layout} layout
 * @returns {void}
 */
function drawColumns(figure, spec, layout) {
    const svg = drawFrame(figure, spec, layout);
    const marks = svg.querySelector('.chart-marks');
    marks.replaceChildren();
    const columnWidth = Math.min(COLUMN_MAX_WIDTH, layout.slotWidth * COLUMN_SLOT_SHARE);
    const totals = spec.labels.map((_, index) => spec.series.reduce((sum, series) => sum + series.values[index], 0));
    const biggest = Math.max(...totals);

    spec.labels.forEach((_, index) => {
        const x = slotCentre(layout, index) - columnWidth / 2;
        const segments = spec.series.filter((series) => series.values[index] > 0);
        let stackTop = PLOT_BOTTOM;
        segments.forEach((series, position) => {
            const isLast = position === segments.length - 1;
            const segmentHeight = (series.values[index] / spec.scale.top) * PLOT_HEIGHT;
            // The gap is taken off the top of every segment but the last, so the stack keeps its true height.
            const gap = isLast ? 0 : Math.min(STACK_GAP, segmentHeight);
            const top = stackTop - segmentHeight;
            const path = svgElement('path', { d: segmentPath(x, top + gap, columnWidth, segmentHeight - gap, isLast), class: 'chart-column' });
            path.style.fill = series.color;
            marks.append(path);
            stackTop = top;
        });
        if (biggest > 0 && totals[index] === biggest) {
            // Kept inside the plot: on an edge column the centred text would overlap the axis or stick out.
            const text = spec.formatValue(totals[index]);
            const halfWidth = (text.length * LABEL_CHAR_WIDTH) / 2;
            const x = Math.min(Math.max(slotCentre(layout, index), layout.left + halfWidth), layout.width - MARGIN.right - halfWidth);
            const label = svgElement('text', { x, y: stackTop - 6, class: 'chart-value', 'text-anchor': 'middle' });
            label.textContent = text;
            marks.append(label);
        }
    });
    drawHits(figure, spec, layout);
}

/**
 * One line per series, with a ringed marker on every point so the series
 * stay readable where they cross.
 * @param {HTMLElement} figure
 * @param {ChartSpec} spec
 * @param {Layout} layout
 * @returns {void}
 */
function drawLines(figure, spec, layout) {
    const svg = drawFrame(figure, spec, layout);
    const marks = svg.querySelector('.chart-marks');
    marks.replaceChildren();
    for (const series of spec.series) {
        const points = spec.labels.map((_, index) => [slotCentre(layout, index), yOf(spec, series.values[index])]);
        const path = svgElement('path', { d: points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x} ${y}`).join(' '), class: 'chart-line' });
        path.style.stroke = series.color;
        marks.append(path);
        for (const [x, y] of points) {
            const marker = svgElement('circle', { cx: x, cy: y, r: MARKER_RADIUS, class: 'chart-marker' });
            marker.style.fill = series.color;
            marks.append(marker);
        }
    }
    drawHits(figure, spec, layout);
}

/**
 * Draws a figure at the width it has now, remembers what was drawn, and
 * watches the figure (once) so a change of width draws it again. The
 * table does not depend on the width: it is written only here, not on
 * resize.
 * @param {HTMLElement} figure - a <figure class="chart"> of admin.html
 * @param {ChartSpec} spec
 * @param {'columns'|'lines'} form
 * @returns {void}
 */
function render(figure, spec, form) {
    const layout = layoutOf(figure, spec);
    if (form === 'columns') drawColumns(figure, spec, layout);
    else drawLines(figure, spec, layout);
    drawTable(figure, spec);
    g_lastRender.set(figure, { spec, form, width: layout.width });
    if (g_observed.has(figure)) return;
    g_observed.add(figure);
    const observer = new ResizeObserver(() => {
        const last = g_lastRender.get(figure);
        if (last === undefined) return;
        const nextLayout = layoutOf(figure, last.spec);
        if (nextLayout.width === last.width) return;
        if (last.form === 'columns') drawColumns(figure, last.spec, nextLayout);
        else drawLines(figure, last.spec, nextLayout);
        last.width = nextLayout.width;
    });
    observer.observe(figure.querySelector('.chart-scroll'));
}

/**
 * Stacked columns chart (the revenue chart).
 * @param {HTMLElement} figure - a <figure class="chart"> of admin.html
 * @param {ChartSpec} spec
 * @returns {void}
 */
export function renderColumnChart(figure, spec) {
    render(figure, spec, 'columns');
}

/**
 * Line chart, one line per series (the rooms chart).
 * @param {HTMLElement} figure - a <figure class="chart"> of admin.html
 * @param {ChartSpec} spec
 * @returns {void}
 */
export function renderLineChart(figure, spec) {
    render(figure, spec, 'lines');
}
