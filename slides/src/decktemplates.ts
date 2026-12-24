// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Deck templates — complete starter decks built into the shell ("New from
 * template…", editor/templategallery.ts).
 *
 * WHAT A TEMPLATE IS. TypeScript data in the compact authoring shape
 * (compact.ts): each slide names one of the template's OWN layouts and gives
 * its text by role, in markdown; charts and tables carry explicit geometry.
 * `buildTemplate` turns that into an ordinary full document on demand — no
 * format change, nothing stored that a template could not also hold as JSON.
 *
 *   1. themedLayouts(): the built-in layouts (model.ts builtinLayouts), with
 *      every colour bound to a palette slot (themeRefs) and every face set to
 *      the template's, saved as the document's own `layouts` under `tpl-*`
 *      ids. Element ids are KEPT, so slides keep their lineage, morph their
 *      chrome, and "Apply layout" still matches by id. New slides from the
 *      layout picker's "This document" row then match the template.
 *   2. expandDoc() (compact.ts) lays the slides out on those layouts.
 *   3. Placeholders a slide did not fill are removed (a chart slide would
 *      otherwise carry a dimmed "Click to add content" under its chart),
 *      except the image slot, which is the invitation to drop a picture.
 *   4. resolveThemeRefs() (palette.ts) — every bound literal equals its
 *      palette slot, a fixed point, as starterDoc() ends with a derive pass.
 *   5. Fresh slide ids (two builds never share one) and `modified`.
 *
 * DETERMINISTIC, NO DOM. Every text box takes its slot's height; none asks
 * for `h: "auto"`, so nothing needs measuring and node can build and validate
 * every template (scripts/test-slides-templates.ts). Whether the words fit
 * is measured in Chromium (scripts/test-slides-templates-browser.mjs).
 *
 * ANY PAGE SIZE. Geometry is authored on the same 1600x900 base the built-in
 * layouts use and scaled per axis, type by the smaller axis — exactly as
 * model.ts scaleLayout does — so a template builds at the deck's own size.
 * The rigs prove 16:9 and 4:3; square and portrait are best effort.
 *
 * FONTS. Only the shell's own faces (fonts.ts BUILTIN_FONTS, declared as
 * `builtin:` entries, no bytes) or system stacks validate.ts knows, so a
 * template adds nothing to the file and validate reports no missing font.
 *
 * LANGUAGE. Content is English placeholder text the author overwrites; once
 * applied it is document content, and locale never enters the document
 * (docs/PLATFORM.md §8). Template NAMES are localised, in the gallery. There
 * is deliberately no t() in this file (docs/DECISIONS.md, 2026-12-21).
 */

import {
  builtinLayouts, uid, applyChartPalette, newDocId, FONT_STACK, chartColorsFor,
  type BentoDoc, type ChartElement, type TableElement, type Slide, type SlideElement, type TableStyle,
} from './model.ts'
import { expandDoc } from './compact.ts'
import { resolveThemeRefs, resolveRef, paletteOf } from './palette.ts'

export const TEMPLATE_IDS = ['pitch', 'status', 'lesson', 'launch', 'research', 'retro'] as const
export type TemplateId = (typeof TEMPLATE_IDS)[number]

type Size = { width: number; height: number }
/** A frame on the 1600x900 authoring base: x, y, w, h. */
type Frame = [number, number, number, number]

/** The colours, faces and chart series a template's theme is made of. */
export interface TemplateLook {
  bg1: string; tx1: string; bg2: string; tx2: string
  accent1: string; accent2: string; accent3: string
  /** body face (a CSS stack) */
  body: string
  /** heading face: titles and kickers */
  heading: string
  /** chart series colours, in order */
  chart: string[]
  /** the title layout sits on the dark bg2 ground, like the section divider */
  darkTitle?: boolean
  /** the palette ref a kicker takes on the dark ground (default accent1), for
   *  a look whose accent 1 does not reach 4.5:1 on bg2 */
  kickerOnDark?: string
}

export interface TemplateChart { kind: 'bar' | 'line'; categories: string[]; series: Array<{ name: string; data: number[] }>; at: Frame }
export interface TemplateTable { rows: string[][]; widths?: number[]; at: [number, number, number] }

/** One slide: a layout, its text by role (markdown), speaker notes. */
export interface TemplateSlide {
  layout: 'title' | 'title-content' | 'two-col' | 'section' | 'three-cards' | 'quote' | 'image-left' | 'image-right'
  notes: string
  title?: string; subtitle?: string; kicker?: string
  body?: string; left?: string; right?: string
  cards?: [string, string, string]
  quote?: string; attribution?: string
  chart?: TemplateChart
  table?: TemplateTable
}

export interface DeckTemplate {
  id: TemplateId
  /** English working title; the gallery shows a localised name instead */
  title: string
  look: TemplateLook
  slides: TemplateSlide[]
}

// --- faces -----------------------------------------------------------------

const INSTRUMENT = "'Instrument Sans', -apple-system, 'Segoe UI', Helvetica, sans-serif"
const FRAUNCES = "'Fraunces', Georgia, serif"
const GEORGIA = "Georgia, 'Times New Roman', serif"
const BUILTIN_FACE: Record<string, NonNullable<BentoDoc['fonts']>[number]> = {
  'Instrument Sans': { family: 'Instrument Sans', asset: 'builtin:instrument-sans', weight: '400 700' },
  Fraunces: { family: 'Fraunces', asset: 'builtin:fraunces-900', weight: '900' },
}
const firstFamily = (stack: string) => stack.split(',')[0].trim().replace(/^['"]|['"]$/g, '')

// --- the six decks -----------------------------------------------------------

/** Frames on the 1600x900 base (the built-in layouts' body areas). */
const FULL: [number, number, number] = [120, 208, 1360]
const RIGHT: Frame = [820, 208, 660, 600]

const TEMPLATES: DeckTemplate[] = [
  {
    id: 'pitch',
    title: 'Pitch deck',
    look: {
      bg1: '#FFFFFF', tx1: '#16161D', bg2: '#0F172A', tx2: '#F8FAFC',
      accent1: '#4F46E5', accent2: '#06B6D4', accent3: '#F59E0B',
      body: INSTRUMENT, heading: INSTRUMENT, chart: ['#4F46E5', '#06B6D4', '#F59E0B', '#10B981'],
      // indigo on navy is 2.8:1; the cyan reads at 8:1
      kickerOnDark: 'accent2',
    },
    slides: [
      { layout: 'title', title: 'Company name', subtitle: 'One line: what you do, and for whom',
        notes: 'Open with the one-liner and stop. Say your name and role, then move on within thirty seconds — investors decide early whether they understand you.' },
      { layout: 'title-content', title: 'The problem',
        body: '- Who has the problem, in one plain sentence\n- What it costs them today, in time or money\n- Why the current workarounds fall short\n\n**A real customer quote lands harder than a statistic.**',
        notes: 'Make the pain concrete with one customer story. Name the person, the moment it hurt and what it cost. Keep numbers to one or two.' },
      { layout: 'image-right', title: 'Our solution', body: '- What the product does, in one sentence\n- The moment the customer feels the difference\n- Why this is hard to copy\n\nAdd a product screenshot on the right.',
        notes: 'Show, do not describe: a screenshot or a ten-second demo beats a list of features. Tie every point back to the problem on the previous slide.' },
      { layout: 'two-col', title: 'Market size', left: '**TAM** — everyone who could use this\n\n**SAM** — those you can reach with today’s product\n\n**SOM** — what you can win in three years\n\nShow your bottom-up maths in the appendix.',
        chart: { kind: 'bar', categories: ['TAM', 'SAM', 'SOM'], series: [{ name: 'Market ($bn)', data: [48, 12, 1.5] }], at: RIGHT },
        notes: 'Build the number bottom-up: customers times price, not a percentage of an analyst report. Be ready to defend the serviceable market, because that is where questions go.' },
      { layout: 'three-cards', title: 'Business model',
        cards: ['**Starter**\nFree for individuals, to build habit and word of mouth', '**Team**\n$12 per seat per month, billed annually', '**Enterprise**\nCustom pricing with security review and support'],
        notes: 'Explain who pays, how much and how often. Mention gross margin and payback period if you know them; if you do not yet, say what you expect and why.' },
      { layout: 'two-col', title: 'Traction', left: '- Monthly active teams, up 3x this year\n- Net revenue retention above 120%\n- 40% of sign-ups from referrals\n\nReplace these with your own numbers.',
        chart: { kind: 'line', categories: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'], series: [{ name: 'Active teams', data: [120, 210, 340, 520, 760, 1100] }], at: RIGHT },
        notes: 'Lead with the one metric that best proves demand, and show its trend rather than a single point. Say what drove the inflection if there is one.' },
      { layout: 'three-cards', title: 'Team',
        cards: ['**Name, CEO**\nWhat they did before, and why it matters here', '**Name, CTO**\nThe system they built that this one resembles', '**Name, Design**\nThe product they shipped that people loved'],
        notes: 'For each person, give the one fact that makes them the right person for this company. Mention key advisors or hires only if they change the story.' },
      { layout: 'section', kicker: 'THE ASK', title: 'Raising $2M seed',
        notes: 'State the amount, the instrument and what it buys: the milestones you will hit and the runway in months. Then stop talking and let them ask questions.' },
      { layout: 'title', title: 'Thank you', subtitle: 'name@company.example · Your website',
        notes: 'Leave this slide up during questions so your contact details stay visible. Thank them for their time and agree on a concrete next step before you leave.' },
    ],
  },
  {
    id: 'status',
    title: 'Project status',
    look: {
      bg1: '#F8FAFC', tx1: '#1C1F24', bg2: '#0C4A6E', tx2: '#F0F9FF',
      accent1: '#0284C7', accent2: '#16A34A', accent3: '#EA580C',
      body: FONT_STACK, heading: FONT_STACK, chart: ['#0284C7', '#94A3B8', '#16A34A', '#EA580C'],
    },
    slides: [
      { layout: 'title', title: 'Project name', subtitle: 'Status update · Week of the review',
        notes: 'Say in one sentence whether the project is on track. Everything after this slide supports that answer, so the audience knows what to listen for.' },
      { layout: 'title-content', title: 'Summary at a glance',
        table: { rows: [['Workstream', 'Status', 'Owner', 'Next step'], ['Design', 'On track', 'Name', 'Final review Friday'], ['Engineering', 'At risk', 'Name', 'Unblock the API change'], ['Data migration', 'On track', 'Name', 'Dry run next week'], ['Launch prep', 'Not started', 'Name', 'Kick-off on the 12th']], widths: [1.3, 1, 1, 2], at: FULL },
        notes: 'Walk the table top to bottom, but only stop on rows that are not on track. Green rows need no commentary; say so and move on.' },
      { layout: 'title-content', title: 'Milestones',
        table: { rows: [['Milestone', 'Planned', 'Forecast', 'Status'], ['Requirements signed off', 'Mar 3', 'Mar 3', 'Done'], ['Beta to first customers', 'Apr 14', 'Apr 21', 'One week late'], ['Security review', 'May 2', 'May 2', 'On track'], ['General availability', 'Jun 1', 'Jun 1', 'On track']], widths: [2, 1, 1, 1.4], at: FULL },
        notes: 'Call out any milestone whose forecast moved since the last update, and why. If a slip does not move the final date, say that explicitly.' },
      { layout: 'two-col', title: 'Planned vs actual', left: '- Spend is tracking 4% under plan\n- Engineering hours ran over in March\n- No change to the overall budget\n\nUpdate the chart with this period’s numbers.',
        chart: { kind: 'bar', categories: ['Jan', 'Feb', 'Mar', 'Apr'], series: [{ name: 'Planned', data: [40, 45, 50, 50] }, { name: 'Actual', data: [38, 44, 56, 47] }], at: RIGHT },
        notes: 'Explain the largest gap between planned and actual, and whether it is timing or a real overrun. Keep it to one or two sentences.' },
      { layout: 'two-col', title: 'Risks and issues', left: '**Risks** — might happen\n- Vendor contract renewal is late\n- Key engineer on leave in May\n- Load test not yet scheduled', right: '**Issues** — happening now\n- API change blocked by another team\n- Test data incomplete for two regions\n- Design review moved twice',
        notes: 'For each item, say the impact if it is not resolved and who owns it. Ask for help on the ones you cannot fix yourself — that is what this meeting is for.' },
      { layout: 'title-content', title: 'Decisions needed',
        body: '1. Approve a one-week slip of the beta, keeping the launch date\n2. Agree who owns the API change between the two teams\n3. Confirm budget for the external load test\n\n**We need answers by Friday to hold the plan.**',
        notes: 'This is the most important slide. Read each decision out, ask for a yes or a no, and write down the answer and the owner before moving on.' },
      { layout: 'title-content', title: 'Next steps',
        body: '- Re-plan the beta with the first customers — Name, Tuesday\n- Meet the platform team about the API — Name, Wednesday\n- Book the load test window — Name, this week\n- Next status update — two weeks from today',
        notes: 'Close by repeating the owners and dates so nobody leaves unsure who does what. Mention when and where the next update will happen.' },
    ],
  },
  {
    id: 'lesson',
    title: 'Lesson',
    look: {
      bg1: '#FBF7EF', tx1: '#2B2A28', bg2: '#2B2A28', tx2: '#FBF7EF',
      accent1: '#D9480F', accent2: '#2F9E44', accent3: '#1971C2',
      body: INSTRUMENT, heading: FRAUNCES, chart: ['#D9480F', '#2F9E44', '#1971C2', '#F08C00'],
    },
    slides: [
      { layout: 'title', title: 'Lesson title', subtitle: 'Subject · Class · Date',
        notes: 'Greet the class and say what today is about in one sentence. If it builds on last lesson, name the link so students can place it.' },
      { layout: 'title-content', title: 'Learning objectives',
        body: 'By the end of this lesson you will be able to:\n\n- **Explain** the key idea in your own words\n- **Apply** it to a new example\n- **Spot** the most common mistake and avoid it',
        notes: 'Read the objectives aloud and leave them up for a moment. Return to this slide at the end so students can check themselves against it.' },
      { layout: 'quote', quote: 'State the key idea here, in one or two sentences a student could repeat.', title: 'The key idea',
        notes: 'Say the idea slowly, then ask a student to put it in their own words. Do not move on until at least one explanation is right.' },
      { layout: 'two-col', title: 'Worked example', left: '**The problem**\n\nWrite the problem here, exactly as students will see it in an exercise.', right: '**Step by step**\n\n1. First, identify what is given\n2. Then choose the method\n3. Work it through, one line per step\n4. Check the answer makes sense',
        notes: 'Think aloud as you solve it: say why you choose each step, not just what it is. Pause before the last step and let the class predict the answer.' },
      { layout: 'three-cards', title: 'Check your understanding',
        cards: ['**Question 1**\nA quick recall question on the key idea', '**Question 2**\nApply the method to a slightly different example', '**Question 3**\nExplain why a wrong answer is wrong'],
        notes: 'Give students two minutes to try these alone, then compare with a partner. Collect answers to question 3 aloud; it shows who has really understood.' },
      { layout: 'title-content', title: 'Common mistakes',
        body: '- **Skipping the check** — always test the answer against the question\n- **Mixing up the terms** — write the definitions next to your work\n- **Rushing the setup** — most errors happen in the first line',
        notes: 'Show one of these mistakes on the board and ask the class to find it. Students remember errors they caught themselves much better than ones they were told about.' },
      { layout: 'quote', quote: 'One sentence that sums up today: the idea, and when to use it.', title: 'Summary',
        notes: 'Ask the class to summarise before you reveal this slide, then compare. Go back to the objectives and ask who feels confident on each one.' },
      { layout: 'title-content', title: 'Homework',
        body: '- Exercises 1 to 5 on page 42\n- Write one example of your own and solve it\n- Bring one question to the next lesson\n\n**Due:** next lesson',
        notes: 'Make sure the due date and the page numbers are clear, and say how long it should take. Mention where to get help if they get stuck.' },
    ],
  },
  {
    id: 'launch',
    title: 'Product launch',
    look: {
      bg1: '#FFFFFF', tx1: '#111114', bg2: '#111114', tx2: '#F5F5F4',
      accent1: '#FF5C39', accent2: '#2563EB', accent3: '#FBBF24',
      body: INSTRUMENT, heading: INSTRUMENT, chart: ['#FF5C39', '#2563EB', '#FBBF24', '#10B981'],
      darkTitle: true,
    },
    slides: [
      { layout: 'title', title: 'Product name', subtitle: 'Launching on the date · Internal kick-off',
        notes: 'Set the energy for the room: say what is launching, when, and why the team should be excited. Keep it under a minute.' },
      { layout: 'quote', quote: 'The change in the world that makes this product matter today.', title: 'Why now',
        notes: 'Explain the shift — in technology, regulation or customer behaviour — that opens this window. If you have one market signal, mention it here.' },
      { layout: 'image-right', title: 'Meet the product', body: '- What it is, in one sentence\n- Who it is for\n- The job it does better than anything else\n\nDrop the hero shot on the right.',
        notes: 'Show the product before you talk about it. Describe the one moment a customer first gets value, in their words, not ours.' },
      { layout: 'three-cards', title: 'Key features',
        cards: ['**Feature one**\nThe benefit it brings, in the customer’s words', '**Feature two**\nWhat it replaces, and how much time it saves', '**Feature three**\nWhy it is only possible with our approach'],
        notes: 'Keep to three features; more than that and none of them stick. For each, say the benefit first and the feature second.' },
      { layout: 'title-content', title: 'Pricing',
        table: { rows: [['Plan', 'Price', 'For', 'Includes'], ['Free', '$0', 'Trying it out', 'Core features, one project'], ['Pro', '$15 / month', 'Individuals', 'Unlimited projects, history'], ['Business', '$40 / seat', 'Teams', 'Admin, SSO, priority support']], widths: [1, 1, 1.2, 2.2], at: FULL },
        notes: 'Explain the logic of the tiers: what makes someone upgrade. Mention any launch discount and when it ends.' },
      { layout: 'title-content', title: 'Launch timeline',
        table: { rows: [['When', 'What', 'Owner'], ['Week −4', 'Press and analyst briefings', 'Comms'], ['Week −2', 'Beta customers go public', 'Product'], ['Launch day', 'Announcement, site and email', 'Marketing'], ['Week +2', 'First results review', 'Everyone']], widths: [1, 2.4, 1.2], at: FULL },
        notes: 'Walk through who does what and when. Flag the one date that cannot move, and who to tell if something slips.' },
      { layout: 'two-col', title: 'Metrics we’ll watch', left: '- **Sign-ups** in the first two weeks\n- **Activation**: share who finish setup\n- **Conversion** from free to paid\n\nTargets on the right; replace them with yours.',
        chart: { kind: 'bar', categories: ['Sign-ups (k)', 'Activation %', 'Paid %'], series: [{ name: 'Target', data: [20, 45, 6] }, { name: 'Stretch', data: [30, 55, 8] }], at: RIGHT },
        notes: 'Say what good looks like before launch, so nobody reinterprets the numbers afterwards. Name who reports each metric and when.' },
      { layout: 'section', kicker: 'LET’S GO', title: 'Thank you',
        notes: 'Close with the launch date and the one thing you need from everyone in the room. Leave time for questions.' },
    ],
  },
  {
    id: 'research',
    title: 'Research talk',
    look: {
      bg1: '#FFFFFF', tx1: '#1F2328', bg2: '#1E3A8A', tx2: '#EFF6FF',
      accent1: '#2563EB', accent2: '#DC2626', accent3: '#059669',
      body: FONT_STACK, heading: GEORGIA, chart: ['#2563EB', '#DC2626', '#059669', '#D97706'],
    },
    slides: [
      { layout: 'title', title: 'Title of the talk', subtitle: 'Author names · Affiliation · Venue and year',
        notes: 'Introduce yourself and your co-authors briefly. Say in one sentence what question the talk answers, so the audience can follow the thread.' },
      { layout: 'title-content', title: 'Motivation',
        body: '- Why this question matters, and to whom\n- What is known already, in one or two lines\n- The gap: what nobody has shown yet\n\nCite the two or three papers that set the stage.',
        notes: 'Start from something the whole audience cares about, then narrow to your gap. Avoid a long literature review; the paper has that.' },
      { layout: 'quote', quote: 'Does the intervention change the outcome, and by how much, under realistic conditions?', title: 'Research question',
        notes: 'State the question exactly as you will answer it, including the population and the measure. Everything after this should map back to it.' },
      { layout: 'two-col', title: 'Method', left: '**Data**\n- Source and time period\n- Sample size and selection\n- What was excluded, and why', right: '**Analysis**\n- Study design\n- Main model or test\n- Robustness checks',
        notes: 'Give enough detail for the audience to trust the result, not to reproduce it. Mention the one design choice reviewers most often ask about.' },
      { layout: 'two-col', title: 'Results', left: '- The treatment group improved faster from week 2\n- The gap widens to 18 points by week 6\n- The effect holds across subgroups\n\nPlot your own series on the right.',
        chart: { kind: 'line', categories: ['W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6'], series: [{ name: 'Treatment', data: [50, 54, 61, 66, 71, 74, 78] }, { name: 'Control', data: [50, 52, 54, 56, 57, 59, 60] }], at: RIGHT },
        notes: 'Tell the audience what to look at before they read the chart. Point to the one comparison that answers the research question.' },
      { layout: 'title-content', title: 'Results in detail',
        table: { rows: [['Measure', 'Treatment', 'Control', 'Difference', 'p'], ['Primary outcome', '78.1', '60.4', '+17.7', '< 0.001'], ['Secondary outcome', '42.3', '38.9', '+3.4', '0.04'], ['Retention at 6 weeks', '91%', '84%', '+7 pts', '0.02']], widths: [2, 1, 1, 1, 0.8], at: FULL },
        notes: 'Highlight the primary outcome and its uncertainty. Do not read every number; the table is there for people who want to check.' },
      { layout: 'title-content', title: 'Limitations',
        body: '- The sample comes from one region\n- Follow-up ends at six weeks\n- Outcomes are self-reported\n\nSay how each one might bias the result, and in which direction.',
        notes: 'Naming limitations yourself builds trust. For each, say whether it likely inflates or deflates the effect.' },
      { layout: 'two-col', title: 'Conclusions', left: '**What we found**\n- The main answer, in one sentence\n- What it means in practice\n- What to study next', right: '**References**\n1. Author, Title, Journal, Year\n2. Author, Title, Journal, Year\n3. Author, Title, Journal, Year',
        notes: 'Repeat the answer to the research question in plain words. End on the next study, then invite questions.' },
    ],
  },
  {
    id: 'retro',
    title: 'Retrospective',
    look: {
      bg1: '#F5F3FF', tx1: '#221F2E', bg2: '#4C1D95', tx2: '#F5F3FF',
      accent1: '#7C3AED', accent2: '#0D9488', accent3: '#F59E0B',
      body: INSTRUMENT, heading: INSTRUMENT, chart: ['#7C3AED', '#0D9488', '#F59E0B', '#EC4899'],
    },
    slides: [
      { layout: 'title', title: 'Sprint retrospective', subtitle: 'Team name · Sprint number · Date',
        notes: 'Set the tone: this is about the process, not about blame. Remind everyone of the time box and that every voice counts.' },
      { layout: 'title-content', title: 'Sprint goals',
        body: '- Goal one — met\n- Goal two — partly met\n- Goal three — moved to next sprint\n\nWrite the goals exactly as the team agreed them.',
        notes: 'Recap what the team set out to do and how it went, briefly. Do not discuss causes yet; that comes on the next slide.' },
      { layout: 'two-col', title: 'What went well, what to improve', left: '**Went well**\n- Pairing on the tricky migration\n- Fast reviews, under a day\n- Clear priorities from the start', right: '**To improve**\n- Late changes to scope\n- Flaky tests slowed releases\n- Too many meetings mid-sprint',
        notes: 'Let the team add their own items before you show yours. Group similar points and vote on the two or three to discuss.' },
      { layout: 'two-col', title: 'Velocity', left: '- Points completed per sprint\n- Committed vs done\n- Look at the trend, not one sprint\n\nUpdate the chart from your tracker.',
        chart: { kind: 'bar', categories: ['S1', 'S2', 'S3', 'S4', 'S5'], series: [{ name: 'Committed', data: [30, 32, 34, 34, 36] }, { name: 'Done', data: [24, 30, 33, 29, 35] }], at: RIGHT },
        notes: 'Use velocity to plan, never to compare people or teams. If the gap between committed and done is growing, ask why before committing more.' },
      { layout: 'title-content', title: 'Action items',
        table: { rows: [['Action', 'Owner', 'Due'], ['Freeze scope two days before sprint end', 'Name', 'Next sprint'], ['Quarantine the flaky tests', 'Name', 'Friday'], ['Move the mid-sprint sync to async', 'Name', 'Next week']], widths: [3, 1, 1.2], at: FULL },
        notes: 'Every action needs one owner and a date. Keep it to three at most; it is better to finish two than to start five.' },
      { layout: 'quote', quote: 'Thanks to Name for unblocking the release at midnight — and to everyone who reviewed so fast.', title: 'Shout-outs',
        notes: 'Invite anyone to give a shout-out, not just the facilitator. Be specific about what the person did and why it mattered.' },
      { layout: 'title-content', title: 'Next sprint',
        body: '- The sprint goal, in one sentence\n- Capacity: who is away\n- The first action item we will check at the next retro\n\n**Next retro:** date and time',
        notes: 'End by agreeing the sprint goal and checking capacity. Note which action item you will review first at the next retrospective.' },
    ],
  },
]

// --- building ----------------------------------------------------------------

/** The authoring base — the same 1600x900 model.ts's (unexported) LAYOUT_BASE
 *  names for the built-in layouts, so template geometry scales with them. */
const BASE = { width: 1600, height: 900 }

const scaler = (size: Size) => {
  const sx = size.width / BASE.width, sy = size.height / BASE.height
  const st = Math.min(sx, sy)
  return {
    box: (x: number, y: number, w: number, h: number) => ({ x: Math.round(x * sx), y: Math.round(y * sy), w: Math.round(w * sx), h: Math.round(h * sy) }),
    type: (n: number) => Math.max(8, Math.round(n * st)),
  }
}

/** A literal with an alpha of its own: #rrggbbaa, #rgba or rgba(). */
const hasAlpha = (lit: string) => /^#([0-9a-f]{4}|[0-9a-f]{8})$/i.test(lit) || /^rgba\(/i.test(lit)

/** The colour a built-in literal plays, as a palette reference. */
function refFor(literal: string, el: SlideElement, dark: boolean, look: TemplateLook): string {
  const lit = literal.toLowerCase()
  if (el.type === 'shape') return lit === '#f3f0ea' || /-bg\d/.test(el.id) ? 'bg1 -5%' : 'accent1'
  const ink = dark ? 'tx2' : 'tx1'
  const muted = dark ? 'tx2 -18%' : 'tx1 +32%'
  const role = el.role ?? ''
  // a kicker on the dark ground takes the look's own accent for it (contrast)
  if (role === 'kicker' && dark && look.kickerOnDark) return look.kickerOnDark
  // a grey written as ink at an alpha (a built-in bound to `tx1 /a`): by role,
  // since its alpha would ride along onto the shade and halve its contrast
  if (hasAlpha(lit)) return role === 'image' ? (dark ? 'tx2 -35%' : 'tx1 +55%') : role === 'kicker' ? 'accent1' : role === 'title' ? ink : muted
  switch (lit) {
    case '#1e2a3a': case '#ffffff': return ink
    case '#45566b': case '#586a80': return muted
    case '#8a98ab': return dark ? 'tx2 -35%' : 'tx1 +55%'
    case '#f7a600': return 'accent1'
  }
  // a literal this map does not know (the built-ins changed): by role
  if (role === 'kicker') return 'accent1'
  if (role === 'subtitle' || role === 'attribution' || role === 'body') return muted
  return ink
}

/** Reading sizes on the 1600x900 base: a template's body text is set for the
 *  back of the room, larger than the built-ins' (which suit a dense deck). */
const BODY_SIZE: Record<string, number> = {
  'lt-sub': 30, 'ltc-body': 34, 'l2c-left': 30, 'l2c-right': 30,
  'l3c-card1': 28, 'l3c-card2': 28, 'l3c-card3': 28, 'lil-body': 30, 'lir-body': 30,
}
/** Where the title layout's colour panel starts, on the base (it runs to the
 *  right edge); the title and subtitle stop short of it. */
const PANEL_X = 1184

/**
 * The built-in layouts in a template's look: `layout-x` → `tpl-x`, names and
 * element ids kept, every colour bound to a palette slot, faces set, body
 * text set larger, and the title layout given a full-height accent panel
 * (`lt-panel`) — the template's signature on its cover. Any ref a built-in
 * already carries is dropped first, so none leaks from elsewhere.
 */
export function themedLayouts(look: TemplateLook, size: Size): Slide[] {
  const sc = scaler(size)
  return builtinLayouts(size).map((ly) => {
    const copy = JSON.parse(JSON.stringify(ly)) as Slide
    const section = ly.id === 'layout-section'
    const dark = section || (!!look.darkTitle && ly.id === 'layout-title')
    copy.id = ly.id.replace(/^layout-/, 'tpl-')
    delete copy.themeRefs
    copy.themeRefs = { background: dark ? 'bg2' : 'bg1' }
    copy.elements = copy.elements.map((el) => {
      const e = el as SlideElement & { themeRefs?: Record<string, string>; fill?: string; color?: string; fontFamily?: string }
      delete e.themeRefs
      const refs: Record<string, string> = {}
      if (e.type === 'shape' && typeof e.fill === 'string') refs.fill = refFor(e.fill, e, dark, look)
      if (e.type === 'text') {
        if (typeof e.color === 'string') {
          refs.color = refFor(e.color, e, dark, look)
          // opaque: resolveThemeRefs keeps a literal's own alpha on the shade
          e.color = '#000000'
        }
        e.fontFamily = e.role === 'title' || e.role === 'kicker' ? look.heading : look.body
        if (BODY_SIZE[e.id]) e.fontSize = sc.type(BODY_SIZE[e.id])
      }
      if (Object.keys(refs).length) e.themeRefs = refs
      return e
    })
    if (ly.id === 'layout-quote' && !copy.elements.some((e) => e.role === 'title')) {
      // a quote slide still has a title a screen reader can announce and the
      // slide list can name: a heading above the quote, in the heading face
      copy.elements.unshift({
        id: 'lq-title', type: 'text', ...sc.box(208, 188, 1232, 80), rotation: 0, opacity: 1,
        html: '', placeholder: 'Click to add title', fontSize: sc.type(36), fontWeight: 700,
        fontFamily: look.heading, color: '#000000', align: 'left', valign: 'middle', lineHeight: 1.2,
        role: 'title', themeRefs: { color: 'tx1' },
      } as SlideElement)
    }
    // paint order is reading order: a kicker drawn above its title is read first
    const kicker = copy.elements.findIndex((e) => e.role === 'kicker')
    const title = copy.elements.findIndex((e) => e.role === 'title')
    if (kicker > title && title >= 0) copy.elements.splice(title, 0, ...copy.elements.splice(kicker, 1))
    if (ly.id === 'layout-title') {
      const panel = sc.box(PANEL_X, 0, BASE.width - PANEL_X, BASE.height)
      const stop = sc.box(PANEL_X - 64, 0, 0, 0).x
      for (const e of copy.elements) if (e.type === 'text') e.w = Math.min(e.w, stop - e.x)
      copy.elements.unshift({
        id: 'lt-panel', type: 'shape', shape: 'rect', ...panel, w: size.width - panel.x,
        rotation: 0, opacity: 1, fill: look.accent1, stroke: 'transparent', strokeWidth: 0, radius: 0,
        themeRefs: { fill: 'accent1' },
      } as SlideElement)
    }
    return copy
  })
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function themeOf(look: TemplateLook, size: Size): BentoDoc['theme'] {
  const s = scaler(size)
  const font = s.type(24)
  const pad = s.type(16)
  // zebra and rules from the ink, at the built-in table's alphas
  const rgb = [1, 3, 5].map((i) => parseInt(look.tx1.slice(i, i + 2), 16)).join(',')
  const table: Partial<TableStyle> = {
    headerBg: look.tx1, headerColor: look.bg1, color: look.tx1,
    zebra: `rgba(${rgb},0.05)`, borderColor: `rgba(${rgb},0.14)`,
    fontSize: font, fontFamily: look.body, cellPadX: s.type(20), cellPadY: pad, radius: s.type(12),
  }
  return {
    background: look.bg1, color: look.tx1, accent: look.accent1,
    fontFamily: look.body, headingFamily: look.heading,
    palette: { bg2: look.bg2, tx2: look.tx2, accent2: look.accent2, accent3: look.accent3 },
    chartPalette: look.chart.slice(),
    table,
  }
}

function chartElement(spec: TemplateChart, doc: { theme: BentoDoc['theme'] }, size: Size): Record<string, unknown> {
  const pal = paletteOf(doc as BentoDoc)
  // the body's muted shade: axis words at 12px still reach 4.5:1 on every look
  const muted = resolveRef('tx1 +32%', pal) ?? pal.tx1
  const rule = resolveRef('tx1 +80%', pal) ?? pal.tx1
  const grid = resolveRef('tx1 +90%', pal) ?? pal.tx1
  const multi = spec.series.length > 1
  const option = applyChartPalette({
    textStyle: { fontFamily: firstFamily(doc.theme.fontFamily) },
    tooltip: { trigger: 'axis' },
    // one series needs no key (charts-lite draws any legend it is given)
    ...(multi ? { legend: { bottom: 0, textStyle: { color: muted } } } : {}),
    grid: { left: 56, right: 16, top: 24, bottom: multi ? 56 : 32 },
    xAxis: { type: 'category', data: spec.categories.slice(), axisLine: { lineStyle: { color: rule } }, axisLabel: { color: muted } },
    yAxis: { type: 'value', axisLabel: { color: muted }, splitLine: { lineStyle: { color: grid } } },
    series: spec.series.map((sr) => spec.kind === 'bar'
      ? { type: 'bar', name: sr.name, data: sr.data.slice(), itemStyle: { borderRadius: [6, 6, 0, 0] } }
      : { type: 'line', name: sr.name, data: sr.data.slice(), smooth: true, symbolSize: 8 }),
  } as Record<string, unknown>, doc.theme)
  const [x, y, w, h] = spec.at
  return { type: 'chart', ...scaler(size).box(x, y, w, h), preset: spec.kind, option, alt: chartAlt(spec) }
}

/** What a screen reader says for a template chart: its kind, then every value by category. */
export function chartAlt(spec: TemplateChart): string {
  const list = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs.join('')
  const kind = spec.kind === 'bar' ? 'Bar chart' : 'Line chart'
  const head = spec.series.length > 1 ? `${kind} comparing ${list(spec.series.map((s) => s.name))}` : `${kind} of ${spec.series[0]?.name ?? 'values'}`
  const rows = spec.series.map((s) => `${s.name}: ${spec.categories.map((c, i) => `${c} ${s.data[i]}`).join(', ')}.`)
  return `${head}, by ${list(spec.categories)}. ${rows.join(' ')}`
}

function tableElement(spec: TemplateTable, theme: BentoDoc['theme'], size: Size): Record<string, unknown> {
  const style = theme.table!
  const cols = spec.rows[0].length
  // one line per row: the text, its padding and the rule — the box hugs the rows
  const rowH = Math.ceil(style.fontSize! * 1.45) + 2 * style.cellPadY! + 1
  const [x, y, w] = spec.at
  const box = scaler(size).box(x, y, w, 0)
  return {
    type: 'table', ...box, h: rowH * spec.rows.length,
    header: true,
    columns: Array.from({ length: cols }, (_, i) => ({ w: spec.widths?.[i] ?? 1 })),
    rows: spec.rows.map((r) => ({ cells: r.map((c) => ({ html: escapeHtml(c) })) })),
    style: { ...style },
    themeRefs: { 'style.headerBg': 'tx1', 'style.headerColor': 'bg1', 'style.color': 'tx1' },
  }
}

const tpl = (id: TemplateId): DeckTemplate => {
  const found = TEMPLATES.find((x) => x.id === id)
  if (!found) throw new Error(`unknown template: ${id}`)
  return found
}

/** How many slides a template builds — without building it. */
export const templateSlideCount = (id: TemplateId): number => tpl(id).slides.length

/** A template's source data, for the rig. Read it; never mutate it. */
export const deckTemplate = (id: TemplateId): DeckTemplate => tpl(id)

/**
 * Build a template into a complete document at `size`. Pure apart from the
 * fresh ids and timestamp; no DOM. The result is resolved (every bound
 * literal equals its slot) and carries its own `tpl-*` layouts.
 */
export function buildTemplate(id: TemplateId, size: Size = { width: 1280, height: 720 }): BentoDoc {
  const t = tpl(id)
  const look = t.look
  const theme = themeOf(look, size)
  const layouts = themedLayouts(look, size)
  const families = [...new Set([look.body, look.heading].map(firstFamily))]
  const fonts = families.filter((f) => BUILTIN_FACE[f]).map((f) => ({ ...BUILTIN_FACE[f] }))
  const slides = t.slides.map((s, i) => {
    const layoutId = `tpl-${s.layout}`
    const layout = layouts.find((l) => l.id === layoutId)!
    const els: Array<Record<string, unknown>> = []
    const role = (r: string, md: string | undefined) => { if (md) els.push({ role: r, md }) }
    role('kicker', s.kicker)
    role('title', s.title)
    role('subtitle', s.subtitle)
    role('body', s.body)
    role('left', s.left)
    role('right', s.right)
    role('quote', s.quote)
    role('attribution', s.attribution)
    s.cards?.forEach((c, k) => role(`card${k + 1}`, c))
    if (s.chart) els.push(chartElement(s.chart, { theme }, size))
    if (s.table) els.push(tableElement(s.table, theme, size))
    return {
      id: `${id}-${i + 1}`, layout: layoutId, notes: s.notes, transition: 'fade',
      themeRefs: { ...layout.themeRefs }, elements: els,
    }
  })
  const doc = expandDoc({
    compact: true, title: t.title, size: { ...size }, theme, fonts, layouts, slides,
  })
  // a placeholder the slide does not fill is not part of the template — but
  // the image slot stays: it is the invitation to drop a picture there
  for (const s of doc.slides) {
    s.elements = s.elements.filter((e) => !(e.type === 'text' && !e.html && e.placeholder && e.role !== 'image'))
  }
  resolveThemeRefs(doc)
  doc.docId = newDocId()
  for (const s of doc.slides) s.id = uid('slide')
  doc.modified = new Date().toISOString()
  return doc
}

/**
 * Re-ink inserted template slides for the deck they land in ("Add its
 * slides"): series colours follow the deck's chart palette, and the literals
 * a template bakes from its OWN ink — chart axis labels, axis lines, grid
 * lines and legend text, table stripes and rules — are re-derived from the
 * deck's ink at the same strengths, so a light template added to a dark deck
 * keeps readable axes and visible rules. Mutates `slides`; run it inside the
 * commit, after resolveThemeRefs.
 */
export function inkForDeck(slides: Slide[], doc: BentoDoc): void {
  const ink = paletteOf(doc).tx1
  const m = /^#([0-9a-f]{6})$/i.exec(ink ?? '')
  const rgb = m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).join(',') : null
  const a = (alpha: number) => `rgba(${rgb},${alpha})`
  const series = chartColorsFor(doc.theme)
  for (const s of slides) for (const e of s.elements) {
    if (e.type === 'chart') {
      const o = (e as ChartElement).option as Record<string, any>
      o.color = series.slice()
      if (!rgb) continue
      if (o.legend?.textStyle) o.legend.textStyle.color = a(0.62)
      for (const ax of [o.xAxis, o.yAxis].flat()) {
        if (!ax) continue
        if (ax.axisLabel) ax.axisLabel.color = a(0.62)
        if (ax.axisLine?.lineStyle) ax.axisLine.lineStyle.color = a(0.22)
        if (ax.splitLine?.lineStyle) ax.splitLine.lineStyle.color = a(0.12)
      }
    } else if (e.type === 'table' && rgb) {
      const st = (e as TableElement).style as Partial<TableStyle> | undefined
      if (st) { st.zebra = a(0.05); st.borderColor = a(0.14) }
    }
  }
}
