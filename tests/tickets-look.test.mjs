/**
 * The Event Tickets look: words stand only on a colour that was made for them.
 *
 * The look's names come in pairs (`--primary` with `--primary-foreground`,
 * `--card` with `--card-foreground`), and Tellop replaces every name whenever
 * a person changes the look. Only a pair stays readable then. So the page's
 * own rules put words only on these grounds:
 *  - the page, ticket paper and the muted fill, in their own inks;
 *  - a poster panel, which is the page turned over: `--foreground` as the
 *    ground and `--background` as the words;
 *  - `--primary` and `--secondary`, each under its own `-foreground`.
 * The magenta (`--primary`) and the violet (`--chart-2`) are otherwise marks:
 * a bar, a strip, a dotted line, the print offset of the event's name. A mark
 * is never the colour of words, and never a ground without its own ink.
 *
 * No browser runs here, so this file reads the page's own rules in
 * `app/globals.css` (everything under "The Event Tickets page") and holds:
 *  - a rule that paints a ground names one colour, and names the ink that is
 *    read on it in the same rule, so nothing inside inherits a stranger's ink
 *    (a rule for `::before` or `::after` draws a shape that holds no words,
 *    and the meter's track is a shape too);
 *  - the ink and the ground are a pair from the list below;
 *  - no rule sets words in a mark.
 * Each check is then shown to fire on a rule planted to break it, and every
 * pair the rules use is measured on this app's own `app/tokens.css`, in both
 * halves.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const SHEET = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const TOKENS = readFileSync(new URL('../app/tokens.css', import.meta.url), 'utf8');
const OWN_RULES_START = 'The Event Tickets page';

/** The grounds each ink may stand on: the pairs a look's names are made in. */
const GROUNDS = {
  // A poster panel: the page turned over.
  background: ['foreground'],
  foreground: ['background', 'card', 'muted'],
  'card-foreground': ['card'],
  'primary-foreground': ['primary'],
  'secondary-foreground': ['secondary'],
  'muted-foreground': ['muted', 'card', 'background'],
};

/** A mark: the magenta and the chart colours. */
const MARK = /var\(--(?:primary|chart-[1-5])\)/;
/** The least a pair of ink and ground must measure for words. */
const WORDS_NEED = 4.5;

/** The rules of a stylesheet's text: each one's selector and its declarations. A rule inside `@media` counts as its own. */
function rulesOf(css) {
  const rules = [];
  const read = (text) => {
    for (const match of text.matchAll(/([^{}]+)\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
      const selector = match[1].trim().replace(/\s+/g, ' ');
      if (selector.startsWith('@')) read(match[2]);
      else rules.push({ selector, declarations: declarationsOf(match[2]) });
    }
  };
  read(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  return rules;
}

function declarationsOf(body) {
  const declarations = new Map();
  for (const line of body.split(';')) {
    const colon = line.indexOf(':');
    if (colon > 0) declarations.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim().replace(/\s+/g, ' '));
  }
  return declarations;
}

/** The page's own rules: everything under its heading comment. */
function ownRules(sheet) {
  const start = sheet.indexOf(OWN_RULES_START);
  assert.ok(start > 0, 'the page’s own rules were not found, so nothing here was measured');
  return rulesOf(sheet.slice(sheet.indexOf('*/', start) + 2));
}

/** The one name a value reads, like `card` for `var(--card)`; `null` for anything else. */
const nameOf = (value) => /^var\(--([a-z0-9-]+)\)$/.exec(value ?? '')?.[1] ?? null;
const isShape = (selector) => /::(?:before|after)$/.test(selector);
const isMeter = (selector) => /\[data-slot="progress-(?:track|indicator)"\]$/.test(selector);

/** The ink and the ground of each rule that paints a ground under words. */
function pairsOf(rules) {
  const pairs = [];
  for (const { selector, declarations } of rules) {
    const ground = declarations.get('background') ?? declarations.get('background-color');
    if (ground === undefined || isShape(selector) || isMeter(selector)) continue;
    pairs.push({ selector, ink: nameOf(declarations.get('color')), ground: nameOf(ground), groundValue: ground });
  }
  return pairs;
}

/** Every break of the rule above in `rules`, in words. */
function lookProblems(rules) {
  const problems = [];
  for (const { selector, declarations } of rules) {
    if (MARK.test(declarations.get('color') ?? '')) problems.push(`${selector}: words are set in a mark`);
  }
  for (const { selector, ink, ground, groundValue } of pairsOf(rules)) {
    if (ground === null) problems.push(`${selector}: its ground is not one name: ${groundValue}`);
    else if (ink === null) problems.push(`${selector}: a ground of --${ground} with no ink named beside it`);
    else if (!(GROUNDS[ink] ?? []).includes(ground)) problems.push(`${selector}: words in --${ink} stand on --${ground}`);
  }
  return problems;
}

test('words stand only on their pair’s own colour, and a mark is never words', () => {
  const rules = ownRules(SHEET);
  // The page's rules were read: the surfaces that carry words are among them.
  for (const selector of ['.tix-poster-face', '.tix-poster-stub', '.tix-ticket', '.tix-ticket-band', '.tix-board', '.tix-step-number', '.tix-guide']) {
    assert.ok(rules.some((rule) => rule.selector === selector), `${selector} was not found`);
  }
  assert.ok(pairsOf(rules).length >= 12, 'too few rules with a ground were read');
  assert.deepEqual(lookProblems(rules), []);
  // The poster's two inks are marks on the panel: the name's print offset reads both.
  const name = rules.find((rule) => rule.selector === '.tix-poster-name');
  assert.match(name?.declarations.get('text-shadow') ?? '', /var\(--primary\).*var\(--chart-2\)/);
});

test('the check fires on each way words can lose their ground', () => {
  const planted = [
    // The poster painted with the magenta itself, under the event's name in the page's colour.
    ['.planted { background: var(--primary); color: var(--background); }', 'stand on'],
    // One half of a pair over the other pair's colour.
    ['.planted { background: var(--card); color: var(--primary-foreground); }', 'stand on'],
    // A ground with no ink named: the words inside inherit one nobody chose.
    ['.planted { background: var(--foreground); }', 'no ink named'],
    ['.planted { background-color: var(--muted); }', 'no ink named'],
    // The violet as a ground: no ink was made for it.
    ['.planted { background: var(--chart-2); color: var(--background); }', 'stand on'],
    // A mixed or shaded ground under words, inside a width rule too.
    ['@media (min-width: 44rem) { .planted { background: linear-gradient(90deg, var(--primary), var(--chart-2)); color: var(--primary-foreground); } }', 'not one name'],
    ['.planted { background: color-mix(in oklab, var(--primary) 20%, var(--card)); color: var(--card-foreground); }', 'not one name'],
    // Words in a mark.
    ['.planted { color: var(--primary); }', 'set in a mark'],
    ['.planted { color: var(--chart-2); }', 'set in a mark'],
  ];
  for (const [css, expected] of planted) {
    const problems = lookProblems(rulesOf(css));
    assert.equal(problems.length, 1, css);
    assert.ok(problems[0].includes(expected), `${css} -> ${problems[0]}`);
  }
  // And each allowed ground passes: a pair, a poster panel, paper, a mark as a shape or an edge.
  const allowed = `
    .a { background: var(--primary); color: var(--primary-foreground); }
    .b { background: var(--foreground); color: var(--background); }
    .c { background: var(--card); color: var(--muted-foreground); }
    .d::before { background: radial-gradient(circle, var(--primary) 0 2px, transparent 3px); }
    .e { border-top: 3px dotted var(--chart-2); text-shadow: 1px 1px 0 var(--primary); }
    .f [data-slot="progress-track"] { background: var(--muted); }
    .g { color: var(--destructive); }`;
  assert.deepEqual(lookProblems(rulesOf(allowed)), []);
});

/** The colours of one half of `tokens.css`: each name with its red, green and blue. */
function halfOf(tokens, opener) {
  const start = tokens.indexOf(`${opener} {`);
  assert.ok(start >= 0, `${opener} was not found in the look`);
  const colours = new Map();
  for (const match of tokens.slice(start, tokens.indexOf('}', start)).matchAll(/--([a-z0-9-]+):\s*#([0-9a-f]{6});/gi)) {
    const number = Number.parseInt(match[2], 16);
    colours.set(match[1], [(number >> 16) & 255, (number >> 8) & 255, number & 255]);
  }
  return colours;
}

/** How far apart two colours are for reading, from 1 (the same) to 21 (black on white). */
function contrast(one, other) {
  const light = (colour) => {
    const [red, green, blue] = colour.map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [upper, lower] = [light(one), light(other)].sort((a, b) => b - a);
  return (upper + 0.05) / (lower + 0.05);
}

test('every pair the page puts words on is readable in this look, in both halves', () => {
  const pairs = pairsOf(ownRules(SHEET)).filter((pair) => pair.ink !== null && pair.ground !== null);
  const used = [...new Set(pairs.map((pair) => `${pair.ink} ${pair.ground}`))].map((line) => line.split(' '));
  assert.ok(used.length >= 6, 'too few pairs were read');
  for (const opener of [':root', '.dark']) {
    const colours = halfOf(TOKENS, opener);
    assert.ok(colours.size >= 30, `${opener}: the look’s colours were not read`);
    for (const [ink, ground] of used) {
      const measured = contrast(colours.get(ink), colours.get(ground));
      assert.ok(measured >= WORDS_NEED, `${opener}: --${ink} on --${ground} measures ${measured.toFixed(2)}`);
    }
    // The measure itself: the page's ink on the page is far apart, a colour on itself is not.
    assert.ok(contrast(colours.get('foreground'), colours.get('background')) > 10);
    assert.equal(contrast(colours.get('primary'), colours.get('primary')), 1);
  }
});
