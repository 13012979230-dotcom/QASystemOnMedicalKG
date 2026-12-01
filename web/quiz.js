/* 猜疾病：看症状，猜疾病。题目、答案和解释都来自图谱本身。 */

import { createGraphView, swatch, typesIn } from './graph-view.js';

const STORE = 'medical-kg-quiz';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createQuiz(root, { api, onOpenCard }) {
  let tally = read();
  let quiz = null;
  let round = 0;

  function read() {
    try {
      return JSON.parse(localStorage.getItem(STORE)) || { rounds: 0, right: 0 };
    } catch (error) {
      return { rounds: 0, right: 0 };
    }
  }

  function save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(tally));
    } catch (error) {
      /* ignore unavailable storage */
    }
  }

  const scoreLine = () => (tally.rounds ? `${tally.right} / ${tally.rounds} 正确` : '准备就绪');

  function shell() {
    const head = el('header', 'quiz-head');
    head.append(el('h1', null, '猜疾病'), el('div', 'quiz-score', scoreLine()));
    const main = el('div', 'quiz-main');
    const left = el('div', 'panel flush');
    const right = el('aside', 'quiz-side');
    main.append(left, right);
    root.replaceChildren(head, main);
    return { left, right };
  }

  const placeholder = () => el('div', 'panel quiz-placeholder', '作答后展示该疾病的症状关联图谱');

  const retry = (again) => {
    const button = el('button', 'btn', '重试');
    button.type = 'button';
    button.addEventListener('click', again);
    return button;
  };

  function render(left, right) {
    const clues = el('ol', 'clues');
    quiz.clues.forEach((clue, index) => {
      const item = el('li');
      item.append(el('span', 'no', String(index + 1).padStart(2, '0')), el('span', null, clue));
      clues.append(item);
    });
    const options = el('div', 'options');
    quiz.options.forEach((name) => {
      const button = el('button', 'option');
      button.type = 'button';
      button.dataset.name = name;
      button.append(el('span', null, name), el('span', 'mark'));
      button.addEventListener('click', () => pick(name, left, right));
      options.append(button);
    });
    left.replaceChildren(el('h2', null, '以下 4 个症状对应哪种疾病？'), clues, options);
    right.replaceChildren(placeholder());
  }

  async function pick(name, left, right) {
    const buttons = [...left.querySelectorAll('.option')];
    buttons.forEach((button) => { button.disabled = true; });
    let payload;
    try {
      payload = await api(`/api/quiz/${quiz.id}/check`, { method: 'POST', body: JSON.stringify({ answer: name }) });
    } catch (error) {
      left.append(el('div', 'failed', `判题失败：${error.message}`), retry(() => pick(name, left, right)));
      return;
    }
    const result = payload.result;
    tally.rounds += 1;
    tally.right += result.correct ? 1 : 0;
    save();
    root.querySelector('.quiz-score').textContent = scoreLine();
    for (const button of buttons) {
      const value = button.dataset.name;
      button.classList.toggle('is-right', value === result.answer);
      button.classList.toggle('is-wrong', value === name && !result.correct);
      button.querySelector('.mark').textContent = value === result.answer ? '答案' : value === name ? '已选' : '';
    }

    const verdict = el('div', `verdict ${result.correct ? 'is-right' : 'is-wrong'}`);
    verdict.append(el('strong', null, result.correct ? `回答正确：${result.answer}` : `正确答案：${result.answer}`));
    if (!result.correct && result.shared.length) {
      verdict.append(el('span', null, `「${name}」与答案共有症状：${result.shared.join('、')}`));
    }
    const actions = el('div', 'actions');
    const next = el('button', 'btn primary', '下一题');
    next.type = 'button';
    next.addEventListener('click', () => start());
    const card = el('button', 'btn', '知识卡片');
    card.type = 'button';
    card.addEventListener('click', () => onOpenCard('Disease', result.answer));
    actions.append(next, card);
    verdict.append(actions);
    left.append(verdict);

    const sidePanel = el('div', 'panel flush');
    sidePanel.append(el('h2', null, `${result.answer} · 关联症状`));
    const frame = el('div', 'graph-frame');
    const view = createGraphView(frame, { onClick: (node) => onOpenCard(node.label, node.name) });
    view.render(payload.graph);
    const legend = el('div', 'legend');
    for (const type of typesIn(payload.graph)) {
      const item = el('span');
      item.append(swatch(type.label), document.createTextNode(type.name));
      legend.append(item);
    }
    sidePanel.append(frame, legend);
    right.replaceChildren(sidePanel);
  }

  async function start() {
    const sequence = ++round;
    const { left, right } = shell();
    left.append(el('div', 'card-loading', '正在出题…'));
    right.append(placeholder());
    let data;
    try {
      data = (await api('/api/quiz')).quiz;
    } catch (error) {
      if (sequence !== round) return;
      left.replaceChildren(el('div', 'failed', `出题失败：${error.message}`), retry(start));
      return;
    }
    if (sequence !== round) return;
    quiz = data;
    render(left, right);
  }

  return { start };
}
