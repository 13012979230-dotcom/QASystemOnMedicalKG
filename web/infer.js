/* 历史咨询反向推测：整合历史会话线索，在只读图谱中反向匹配潜在疾病并生成就医与生活建议。
 * 所有动态文本均通过 textContent 写入，严格遵循 CSP 策略。
 */

import { createGraphView, swatch, typesIn } from './graph-view.js';

const PRESETS = [
  { label: '口渴 · 多尿 · 消瘦', text: '口渴、多尿、乏力、体重减轻' },
  { label: '发热 · 咳嗽 · 咽痛', text: '发热、咳嗽、咽喉痛、鼻塞' },
  { label: '头痛 · 眩晕 · 心悸', text: '头痛、眩晕、心悸、耳鸣' },
];

function el(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content instanceof Node) node.append(content);
  else if (content !== undefined) node.textContent = content;
  return node;
}

function parseBlock(block) {
  let type = 'message';
  const data = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) type = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return null;
  try {
    return { type, data: JSON.parse(data.join('\n')) };
  } catch (error) {
    return null;
  }
}

export function createInfer(root, { api, errorMessage, onOpenCard }) {
  let consultations = [];
  const selected = new Set();
  let busy = false;
  let extraValue = '';
  let refs = null;

  function entityChip(label, name, extraClass = '') {
    const btn = el('button', `chip${extraClass ? ` ${extraClass}` : ''}`);
    btn.type = 'button';
    btn.append(swatch(label), document.createTextNode(name));
    btn.addEventListener('click', () => onOpenCard(label, name));
    return btn;
  }

  function plainTag(text, extraClass = '') {
    return el('span', `tag-pill${extraClass ? ` ${extraClass}` : ''}`, text);
  }

  function ensureShell() {
    if (refs) return refs;
    const layout = el('div', 'infer-layout');

    const side = el('aside', 'infer-side');
    const historyPanel = el('section', 'panel infer-panel');
    const head = el('div', 'infer-panel-head');
    head.append(el('h2', null, '历史咨询记录'));
    const tools = el('div', 'infer-mini-actions');
    const selectAll = el('button', 'link-btn', '全选');
    selectAll.type = 'button';
    const clearAll = el('button', 'link-btn', '清空');
    clearAll.type = 'button';
    tools.append(selectAll, clearAll);
    head.append(tools);
    const list = el('div', 'consult-list');
    historyPanel.append(head, list);

    const extraPanel = el('section', 'panel infer-panel');
    extraPanel.append(el('h2', null, '补充症状'));
    const textarea = el('textarea', 'infer-textarea');
    textarea.rows = 3;
    textarea.placeholder = '输入当前症状或不适，如：口渴、多尿、乏力…';
    textarea.setAttribute('aria-label', '补充症状描述');
    const presets = el('div', 'preset-row');
    for (const item of PRESETS) {
      const btn = el('button', 'preset-chip', item.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        textarea.value = item.text;
        extraValue = item.text;
        syncRunButton();
      });
      presets.append(btn);
    }
    const runBtn = el('button', 'btn primary lg block', '开始反向推测');
    runBtn.type = 'button';
    extraPanel.append(textarea, presets, runBtn);
    side.append(historyPanel, extraPanel);

    const main = el('section', 'infer-main');
    const empty = el('div', 'panel infer-empty');
    empty.append(
      el('h2', null, '基于历史咨询进行反向推测'),
      el('p', null, '勾选左侧咨询记录或补充症状，自动匹配潜在疾病并生成就医与生活建议。'),
    );
    main.append(empty);

    layout.append(side, main);
    root.replaceChildren(layout);

    selectAll.addEventListener('click', () => {
      for (const item of consultations) selected.add(item.id);
      renderConsultations();
      syncRunButton();
    });
    clearAll.addEventListener('click', () => {
      selected.clear();
      renderConsultations();
      syncRunButton();
    });
    textarea.addEventListener('input', () => {
      extraValue = textarea.value;
      syncRunButton();
    });
    runBtn.addEventListener('click', () => runInference());

    refs = { list, textarea, runBtn, main, empty, tools };
    return refs;
  }

  function syncRunButton() {
    if (!refs) return;
    const hasInput = selected.size > 0 || extraValue.trim().length > 0;
    refs.runBtn.disabled = busy || !hasInput;
    refs.runBtn.textContent = busy ? '正在推测…' : '开始反向推测';
  }

  function renderConsultations() {
    const { list, tools } = ensureShell();
    list.replaceChildren();
    tools.hidden = consultations.length === 0;
    if (!consultations.length) {
      list.append(el('div', 'consult-empty', '暂无历史咨询，可在下方直接输入或点选症状。'));
      return;
    }
    for (const item of consultations) {
      const card = el('label', `consult-item${selected.has(item.id) ? ' is-selected' : ''}`);
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.checked = selected.has(item.id);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selected.add(item.id);
        else selected.delete(item.id);
        card.classList.toggle('is-selected', checkbox.checked);
        syncRunButton();
      });
      const body = el('div', 'consult-body');
      const top = el('div', 'consult-top');
      top.append(el('strong', null, item.title), el('span', 'consult-count', `${item.turn_count} 轮`));
      body.append(top);
      const questions = (item.questions || []).filter((q) => q !== item.title).slice(0, 2);
      if (questions.length) {
        const preview = el('div', 'consult-questions');
        for (const q of questions) preview.append(el('span', null, q));
        body.append(preview);
      }
      card.append(checkbox, body);
      list.append(card);
    }
  }

  function adviceGroup(title, nodes, label, chipClass = '') {
    const block = el('div', 'advice-block');
    block.append(el('h3', null, title));
    if (!nodes || !nodes.length) {
      block.append(el('span', 'muted-text', '暂无记录'));
      return block;
    }
    const row = el('div', 'chips');
    for (const name of nodes) {
      row.append(label ? entityChip(label, name, chipClass) : plainTag(name, chipClass));
    }
    block.append(row);
    return block;
  }

  function renderAdviceStream(container, rawText) {
    container.replaceChildren();
    const text = String(rawText || '').trim();
    if (!text) return;
    const parts = text.split(/(?=【[^】]+】)/g).map((part) => part.trim()).filter(Boolean);
    if (parts.length <= 1 && !text.startsWith('【')) {
      container.append(el('p', 'synthesis-para', text));
      return;
    }
    for (const part of parts) {
      const match = part.match(/^【([^】]+)】([\s\S]*)$/);
      const item = el('div', 'synthesis-section');
      if (match) {
        item.append(el('h3', null, match[1]), el('p', 'synthesis-para', match[2].trim()));
      } else {
        item.append(el('p', 'synthesis-para', part));
      }
      container.append(item);
    }
  }

  function renderReport(report, streamHost) {
    const { main } = ensureShell();
    const wrap = el('div', 'infer-results');

    const clueBar = el('section', 'panel clue-bar');
    const clueHead = el('div', 'section-head');
    clueHead.append(el('h2', null, '识别线索'));
    const clueChips = el('div', 'chips');
    for (const sym of report.symptoms || []) clueChips.append(entityChip('Symptom', sym));
    for (const dis of report.mentioned_diseases || []) clueChips.append(entityChip('Disease', dis));
    if (!clueChips.childNodes.length) {
      clueChips.append(el('span', 'muted-text', '未匹配到标准症状实体'));
    }
    clueBar.append(clueHead, clueChips);
    wrap.append(clueBar);

    const candidates = report.candidates || [];
    if (candidates.length) {
      const candSection = el('section', 'panel');
      candSection.append(el('div', 'section-head', el('h2', null, '反向推测候选方向')));
      const grid = el('div', 'cand-grid');
      candidates.forEach((cand, idx) => {
        const card = el('article', 'cand-card');
        const top = el('div', 'cand-top');
        const titleWrap = el('div', 'cand-title');
        titleWrap.append(
          el('span', 'cand-rank', `0${idx + 1}`),
          el('h3', null, cand.name),
        );
        const openBtn = el('button', 'btn small', '知识卡片');
        openBtn.type = 'button';
        openBtn.addEventListener('click', () => onOpenCard('Disease', cand.name));
        top.append(titleWrap, openBtn);

        const badgeRow = el('div', 'cand-badges');
        badgeRow.append(
          plainTag(cand.hits ? `重合症状 ${cand.hits} 项` : '历史提及疾病', 'is-highlight'),
        );
        for (const dept of (cand.departments || []).slice(0, 2)) {
          badgeRow.append(plainTag(dept));
        }
        card.append(top, badgeRow);

        if (cand.matched && cand.matched.length) {
          const matchedRow = el('div', 'chips');
          for (const s of cand.matched) matchedRow.append(entityChip('Symptom', s));
          card.append(matchedRow);
        }
        grid.append(card);
      });
      candSection.append(grid);
      wrap.append(candSection);

      const adviceGrid = el('div', 'advice-grid');
      const visit = report.visit || {};
      const visitCard = el('section', 'panel advice-card is-visit');
      visitCard.append(
        el('div', 'section-head', el('h2', null, '就医建议')),
        adviceGroup('建议就诊科室', visit.departments, 'Department'),
        adviceGroup('建议咨询检查', visit.checks, 'Check'),
        adviceGroup('常见治疗方式', visit.cure_ways, null),
        adviceGroup('需留意并发症', visit.complications, 'Disease'),
      );

      const life = report.lifestyle || {};
      const lifeCard = el('section', 'panel advice-card is-life');
      lifeCard.append(
        el('div', 'section-head', el('h2', null, '生活与饮食建议')),
        adviceGroup('宜吃食物', life.do_eat, 'Food', 'is-good'),
        adviceGroup('忌吃食物', life.no_eat, 'Food', 'is-warn'),
        adviceGroup('推荐食谱', life.recipes, 'Food'),
      );
      if (life.prevents && life.prevents.length) {
        const prevBlock = el('div', 'advice-block');
        prevBlock.append(el('h3', null, '日常预防调护'));
        const prevList = el('div', 'prevent-list');
        for (const item of life.prevents) {
          const row = el('p', 'prevent-item');
          row.append(el('strong', null, `${item.disease}：`), document.createTextNode(item.text));
          prevList.append(row);
        }
        prevBlock.append(prevList);
        lifeCard.append(prevBlock);
      }
      adviceGrid.append(visitCard, lifeCard);
      wrap.append(adviceGrid);
    }

    wrap.append(streamHost);

    const graphNodes = report.graph?.nodes || [];
    if (graphNodes.length) {
      const graphPanel = el('section', 'panel infer-graph-panel');
      graphPanel.append(el('div', 'section-head', el('h2', null, '反向推测依据图谱')));
      const frame = el('div', 'graph-frame');
      const gv = createGraphView(frame, { onClick: (node) => onOpenCard(node.label, node.name) });
      gv.render(report.graph);
      const legend = el('div', 'legend');
      for (const type of typesIn(report.graph)) {
        const item = el('span');
        item.append(swatch(type.label), document.createTextNode(type.name));
        legend.append(item);
      }
      graphPanel.append(frame, legend);
      wrap.append(graphPanel);
    }

    main.replaceChildren(wrap);
  }

  async function runInference() {
    if (busy) return;
    const { main, textarea } = ensureShell();
    extraValue = textarea.value;
    const ids = [...selected];
    const extra = extraValue.trim();
    if (!ids.length && !extra) return;

    busy = true;
    syncRunButton();

    const streamCard = el('section', 'panel synthesis-card is-streaming');
    streamCard.append(el('div', 'section-head', el('h2', null, '综合健康参考建议')));
    const statusLine = el('div', 'status-line');
    const statusText = document.createTextNode('正在连接图谱与分析引擎…');
    statusLine.append(el('span', 'spinner'), statusText);
    const streamBody = el('div', 'synthesis-body');
    streamCard.append(statusLine, streamBody);
    main.replaceChildren(streamCard);

    let fullText = '';
    try {
      const response = await fetch('/api/infer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversation_ids: ids, extra_text: extra }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const handlers = {
        status: (data) => {
          statusLine.hidden = false;
          statusText.textContent = data.text;
        },
        report: (data) => {
          renderReport(data, streamCard);
        },
        text: (data) => {
          statusLine.hidden = true;
          fullText += data.delta;
          renderAdviceStream(streamBody, fullText);
        },
        done: () => {
          statusLine.remove();
          streamCard.classList.remove('is-streaming');
        },
        error: (data) => {
          statusLine.remove();
          streamCard.classList.remove('is-streaming');
          streamCard.append(el('div', 'failed', data.message));
        },
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut = buffer.indexOf('\n\n');
        while (cut >= 0) {
          const event = parseBlock(buffer.slice(0, cut));
          buffer = buffer.slice(cut + 2);
          cut = buffer.indexOf('\n\n');
          if (event && handlers[event.type]) handlers[event.type](event.data);
        }
      }
      streamCard.classList.remove('is-streaming');
      if (statusLine.isConnected) statusLine.remove();
    } catch (error) {
      streamCard.classList.remove('is-streaming');
      if (statusLine.isConnected) statusLine.remove();
      streamCard.append(el('div', 'failed', error.message));
    } finally {
      busy = false;
      syncRunButton();
    }
  }

  async function open({ preferIds = null, autoRun = false } = {}) {
    ensureShell();
    try {
      consultations = (await api('/api/consultations')).consultations || [];
    } catch (error) {
      consultations = [];
    }
    const validIds = new Set(consultations.map((c) => c.id));
    if (Array.isArray(preferIds) && preferIds.length) {
      selected.clear();
      for (const id of preferIds) {
        if (validIds.has(id)) selected.add(id);
      }
    }
    if (!selected.size && consultations.length) {
      for (const item of consultations.slice(0, 3)) selected.add(item.id);
    }
    for (const id of [...selected]) {
      if (!validIds.has(id)) selected.delete(id);
    }
    renderConsultations();
    syncRunButton();
    if (autoRun && (selected.size > 0 || extraValue.trim())) {
      await runInference();
    }
  }

  return { open };
}
