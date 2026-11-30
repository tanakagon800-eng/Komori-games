// net.js — Komori craft マルチプレイ
// 本体（HTML）とは別ファイル。HTML と同じフォルダに置く。
// 本体が用意する接続口:
//   NETH.menu()                       メニューの「マルチプレイ」を押した時に呼ばれる
//   NETH.tick(dt)                     毎フレーム呼ばれる（dt は秒）
//   NETH.onBlock(x,y,z,v,古いv)       自分がブロックを変えた時に呼ばれる
//   KC.p / KC.yaw / KC.pitch / KC.play / KC.seed / KC.tod   今のゲームの状態（見るだけ）
//   KC.setBlock(x,y,z,v)              相手の操作を反映する（送り返されない）
//   KC.blockAt(x,y,z) / KC.toast(文字) / KC.scene / KC.cam / KC.THREE
//
// ステップ A2: マルチプレイの画面（通信はまだなし）
//   マルチプレイ → 「部屋を作る」「部屋に入る」「コード入力」
//   次のステップで通信をつなぐ時は、下の NET.ui の 3 つ（create / join / code）を差し替える。
(() => {
  'use strict';
  if (!window.NETH || !window.KC) return; // 本体が無ければ何もしない

  const N = window.NETH;
  const K = window.KC;

  // ---------- 画面から呼ぶ「通信の入口」（A2 では全部「準備中」）----------
  // 次のステップで本物に差し替える。引数は画面で入力された内容。
  N.ui = {
    create: (opt) => K.toast('通信はまだ準備中です（部屋を作る）'),   // opt = {name, room, max}
    join:   (room) => K.toast('通信はまだ準備中です（部屋に入る）'), // room = 一覧で選んだ部屋
    code:   (opt) => K.toast('通信はまだ準備中です（コード入力）'),  // opt = {name, code}
    list:   () => [],                                                  // 部屋の一覧（A2 は空）
  };

  // ---------- 小さな部品 ----------
  const KEY_NAME = 'komoricraft-mpname';
  const CODE_LEN = 6;
  const $ = (id) => document.getElementById(id);
  const beep = () => { try { if (typeof click === 'function') click(); } catch (e) {} }; // 本体のクリック音

  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const k in attrs) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'onclick') e.onclick = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    for (const c of kids) e.append(c);
    return e;
  };
  const btn = (text, onclick, id) => el('button', { class: 'b', id: id || '', onclick: () => { beep(); onclick(); } }, text);
  const label = (t) => el('div', { class: 'l' }, t);
  const row = (...b) => el('div', { class: 'row' }, ...b);
  const input = (id, o = {}) => el('input', { id, type: 'text', autocomplete: 'off', spellcheck: 'false', ...o });
  const screen = (id, ...kids) => {
    const w = el('div', { class: 'cw', id }, el('div', { class: 'col' }, ...kids));
    document.body.append(w);
    return w;
  };

  const loadName = () => { try { return localStorage.getItem(KEY_NAME) || ''; } catch (e) { return ''; } };
  const saveName = (v) => { try { localStorage.setItem(KEY_NAME, v); } catch (e) {} };
  const cleanName = (s) => (s || '').replace(/\s+/g, ' ').trim().slice(0, 16);
  const myName = () => cleanName($('mpn').value) || 'プレイヤー';

  // ---------- 画面の出し入れ ----------
  const IDS = ['mpm', 'mpc', 'mpj', 'mpk']; // main / create / join / code
  const open = (id) => {
    // 入力欄は自動で選ばない（スマホで画面キーボードが出ると画面が縮んで GUI が小さくなるため／
    // 選ばれたままだと矢印キーのポインターも動かせないため）。入力したい時は欄をクリックする。
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    for (const i of IDS) $(i).classList.toggle('show', i === id);
  };
  const closeAll = () => { for (const i of IDS) $(i).classList.remove('show'); };
  const topOpen = () => IDS.find((i) => $(i).classList.contains('show'));

  // ---------- メイン: 部屋を作る / 部屋に入る / コード入力 ----------
  const build = () => {
    // 1) メイン画面
    screen('mpm',
      el('div', { class: 't' }, 'マルチプレイ'),
      label('あなたの名前'),
      input('mpn', { maxlength: '16', placeholder: 'プレイヤー' }),
      btn('部屋を作る', () => { saveName(cleanName($('mpn').value)); open('mpc'); }),
      btn('部屋に入る', () => { saveName(cleanName($('mpn').value)); renderList(); open('mpj'); }),
      btn('コード入力', () => { saveName(cleanName($('mpn').value)); $('mpkr').style.display = 'none'; open('mpk'); }),
      btn('戻る', closeAll),
    );
    $('mpn').value = loadName();

    // 2) 部屋を作る
    let max = 4;
    const maxBtn = btn('', () => { max = max >= 8 ? 2 : max + 1; showMax(); });
    const showMax = () => { maxBtn.textContent = '最大人数: ' + max + ' 人'; };
    showMax();
    screen('mpc',
      el('div', { class: 't' }, '部屋を作る'),
      label('部屋の名前'),
      input('mpcr', { maxlength: '24', placeholder: 'れいわの部屋' }),
      maxBtn,
      el('div', { class: 'l c' }, '※ いま遊んでいるワールドが部屋になります'),
      row(
        btn('作成する', () => {
          const room = ($('mpcr').value || '').trim() || (myName() + 'の部屋');
          N.ui.create({ name: myName(), room, max });
        }),
        btn('戻る', () => open('mpm')),
      ),
    );

    // 3) 部屋に入る（一覧）
    const list = el('div', { id: 'mpl', class: 'hsc' });
    list.style.cssText += ';min-height:calc(var(--u)*48);display:flex;flex-direction:column;gap:calc(var(--u)*2)';
    screen('mpj',
      el('div', { class: 't' }, '部屋に入る'),
      list,
      row(
        btn('更新', () => renderList()),
        btn('戻る', () => open('mpm')),
      ),
    );

    // 4) コード入力
    screen('mpk',
      el('div', { class: 't' }, 'コード入力'),
      label('友だちに教えてもらった ' + CODE_LEN + ' 文字のコード'),
      input('mpkc', { maxlength: String(CODE_LEN), placeholder: 'ABC123', style: 'text-align:center;text-transform:uppercase;letter-spacing:.2em' }),
      el('div', { class: 'r', id: 'mpkr' }),
      row(
        btn('入る', submitCode),
        btn('戻る', () => open('mpm')),
      ),
    );
    // Enter で入力を終える → 矢印キーでポインターを動かせる（Esc は 1 つ戻る）
    for (const id of ['mpn', 'mpcr', 'mpkc']) {
      $(id).addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        $(id).blur();
      });
    }
    $('mpkc').addEventListener('input', (e) => { // 英数字だけ・大文字にそろえる
      const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (v !== e.target.value) e.target.value = v;
      $('mpkr').style.display = 'none';
    });
  };

  const submitCode = () => {
    const code = $('mpkc').value.trim().toUpperCase();
    const r = $('mpkr');
    if (!new RegExp('^[A-Z0-9]{' + CODE_LEN + '}$').test(code)) {
      r.textContent = 'コードは英数字 ' + CODE_LEN + ' 文字です';
      r.style.display = 'block';
      return;
    }
    r.style.display = 'none';
    N.ui.code({ name: myName(), code });
  };

  const renderList = () => {
    const box = $('mpl');
    const rooms = N.ui.list() || [];
    box.replaceChildren();
    if (!rooms.length) {
      const m = el('div', {}, '入れる部屋はまだありません');
      m.style.cssText = 'color:#a0a0a0;text-align:center;padding:calc(var(--u)*8) 0';
      box.append(m);
      return;
    }
    for (const r of rooms) {
      box.append(btn((r.room || '部屋') + '　' + (r.count || 0) + '/' + (r.max || 0), () => N.ui.join(r)));
    }
  };

  // ---------- Esc で 1 つ戻る / 閉じる（本体の Esc より先に処理）----------
  addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || e.isComposing) return;
    const t = topOpen();
    if (!t) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (t === 'mpm') closeAll(); else open('mpm');
  }, true);

  // ---------- 本体との接続 ----------
  build();
  N.menu = () => open('mpm'); // 本体のメニュー「マルチプレイ」から呼ばれる

  // 次のステップ以降で中身を作る（今は何もしない）
  N.tick = (dt) => {};
  N.onBlock = (x, y, z, v, oldV) => {};
})();
