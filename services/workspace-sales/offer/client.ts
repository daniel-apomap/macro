// Runs on the customer's page. Node strips the types when the service starts,
// so this file may use nothing but the browser and erasable syntax.

const element = <T extends Element>(id: string, kind: { new (): T }): T => {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw new Error(`Missing ${id}`);
  return found;
};

const main = document.querySelector('main');
const texts = main instanceof HTMLElement ? main.dataset : {};
// The page's own address is its credential, so requests stay below it.
const base = location.pathname.replace(/\/$/, '');

/** Opened from the app to sign on site: not a visit by the customer. */
const isTeam = location.hash === '#team';
if (isTeam) element('back', HTMLAnchorElement).hidden = false;

const post = (path: string, body: object) =>
  fetch(`${base}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

if (!isTeam) void post('seen', {}).catch(() => undefined);

const answer = element('answer', HTMLParagraphElement);

async function say(
  path: string,
  body: object,
  success?: string
): Promise<boolean> {
  const response = await post(path, body).catch(() => undefined);
  answer.textContent =
    (response?.ok
      ? success
      : response?.status === 429
        ? texts.limited
        : texts.failed) ?? '';
  return response?.ok ?? false;
}

// Questions
const question = element('question', HTMLFormElement);
const ask = element('ask', HTMLButtonElement);
ask.addEventListener('click', () => {
  question.hidden = !question.hidden;
  ask.setAttribute('aria-expanded', String(!question.hidden));
  if (!question.hidden) question.querySelector('textarea')?.focus();
});
question.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = String(new FormData(question).get('text') ?? '').trim();
  if (text && (await say('question', { text }, texts.asked))) {
    question.reset();
    question.hidden = true;
    ask.setAttribute('aria-expanded', 'false');
  }
});
document.getElementById('extend')?.addEventListener('click', () => {
  void say('extension', {}, texts.extended);
});

// Options
const chosen = () =>
  [
    ...document.querySelectorAll<HTMLInputElement>(
      'input[name=option]:checked'
    ),
  ].map((input) => input.value);
let latestPricing = 0;
async function reprice(): Promise<void> {
  latestPricing += 1;
  const pricing = latestPricing;
  const response = await post('price', { options: chosen() }).catch(
    () => undefined
  );
  if (!response?.ok || pricing !== latestPricing) return;
  const { lines, net, netCents, gross, savings } = await response.json();
  element('lines', HTMLDivElement).innerHTML = lines;
  const total = element('net', HTMLParagraphElement);
  total.textContent = net;
  total.dataset.cents = String(netCents);
  element('bar-net', HTMLElement).textContent = net;
  element('gross', HTMLSpanElement).textContent = gross;
  element('savings', HTMLParagraphElement).textContent = savings;
}
for (const input of document.querySelectorAll('input[name=option]'))
  input.addEventListener('change', () => void reprice());

// Signature
const pad = document.getElementById('pad');
if (pad instanceof SVGSVGElement) {
  const strokes: number[][] = [];
  const path = pad.querySelector('path');
  const hint = element('hint', HTMLSpanElement);
  const clear = element('clear', HTMLButtonElement);
  const typed = element('typed', HTMLInputElement);
  const { width, height } = pad.viewBox.baseVal;

  const draw = () => {
    path?.setAttribute(
      'd',
      strokes
        .map((points) => {
          let shape = '';
          for (let index = 0; index < points.length; index += 2)
            shape += `${index ? 'L' : 'M'}${points[index]} ${points[index + 1]}`;
          return shape;
        })
        .join('')
    );
    hint.hidden = strokes.length > 0;
    element('problem', HTMLParagraphElement).textContent = '';
    clear.hidden = strokes.length === 0;
  };
  const pointAt = (event: PointerEvent): [number, number] => {
    const box = pad.getBoundingClientRect();
    const place = (at: number, size: number, max: number) =>
      Math.round(Math.min(Math.max(at / size, 0), 1) * max);
    return [
      place(event.clientX - box.left, box.width, width),
      place(event.clientY - box.top, box.height, height),
    ];
  };

  let current: number[] | undefined;
  pad.addEventListener('pointerdown', (event) => {
    pad.setPointerCapture(event.pointerId);
    const [x, y] = pointAt(event);
    // A tap is a dot, which needs two points to show.
    current = [x, y, x, y];
    strokes.push(current);
    draw();
  });
  pad.addEventListener('pointermove', (event) => {
    if (!current || current.length > 3900) return;
    const [x, y] = pointAt(event);
    if (x === current.at(-2) && y === current.at(-1)) return;
    current.push(x, y);
    draw();
  });
  const end = () => {
    current = undefined;
  };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
  clear.addEventListener('click', () => {
    strokes.length = 0;
    draw();
  });

  const form = element('sign', HTMLFormElement);
  const name = element('name', HTMLInputElement);
  const confirmed = element('confirm', HTMLInputElement);
  const problem = element('problem', HTMLParagraphElement);
  const submit = form.querySelector('button[type=submit]');

  // A hint goes once people act on it.
  form.addEventListener('input', () => {
    problem.textContent = '';
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const missing =
      strokes.length === 0 && !typed.checked
        ? problem.dataset.signature
        : name.value.trim().length < 3
          ? problem.dataset.name
          : !confirmed.checked
            ? problem.dataset.confirm
            : undefined;
    problem.textContent = missing ?? '';
    if (missing || !(submit instanceof HTMLButtonElement)) return;

    submit.disabled = true;
    const response = await post('accept', {
      name: name.value.trim(),
      strokes: strokes.length > 0 ? strokes : null,
      options: chosen(),
      net: Number(element('net', HTMLParagraphElement).dataset.cents),
    }).catch(() => undefined);
    if (response?.ok || response?.status === 409) {
      if (!response.ok) problem.textContent = texts.changed ?? '';
      location.reload();
      return;
    }
    submit.disabled = false;
    problem.textContent =
      (response?.status === 429 ? texts.limited : texts.failed) ?? '';
  });
}
