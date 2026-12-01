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
// ステップ B1: 通信部品（PeerJS）を読み込み、部屋コードの発行と接続を行う。つながったかを画面に出すだけ。
//   部屋を作る → 6 文字のコードを発行して待つ / コード入力 → そのコードの部屋につなぐ
//   まだワールドや操作は送らない（それは次のステップ）。
// ステップ B2: 「こんにちは」を送り合う最小のチャット欄（「つながり」画面の「チャット」ボタン）
//   メッセージは { t:'chat', name, text }。ゲスト→ホスト→ほかのゲスト、の順に中継する。
// ステップ C1: 位置・向き・持ち物の送受信（1 秒に 15 回）。相手の姿はまだ出さず、数値を画面の左上に出して確認する。
//   { t:'pos', x,y,z, yaw,pitch, hold, pl }。ゲスト→ホスト→ほかのゲスト、の順に配る（ホストが id と名前を付ける）。
//   本体の KC.hold（持ち物の番号）を使う。
// ステップ D1: ホストのワールドをみんなで遊ぶ
//   部屋を作る → ホストが自分のワールドを選ぶ → ホストがそのワールドで遊び始め、部屋コードを発行
//   ゲストがつながる → ホストが今のワールドの中身（地形の種・ブロックの変更・時刻など）を細切れにして送る
//   → ゲストが同じワールドで遊び始める（ゲストの端末には保存されない）
//   ブロックの置き・壊しは { t:'blk', a:[x,y,z,v, ...] } でホスト経由で全員へ。
//   本体の接続口: KC.worlds / KC.playWorld / KC.worldData / KC.worldMeta / KC.startShared / NETH.onStart / NETH.onQuit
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
  const IDS = ['mpm', 'mpc', 'mpj', 'mpk', 'mps', 'mpt', 'mpw']; // main / create / join / code / status（接続の状態）/ chat / world（ワールド選び）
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
      btn('部屋を作る', () => { saveName(cleanName($('mpn').value)); openCreate(); }),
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
      btn('', () => { renderWorlds(); open('mpw'); }, 'mpcw'),
      maxBtn,
      el('div', { class: 'l c' }, '※ あなたのワールドで、みんなで遊びます'),
      row(
        btn('作成する', () => {
          refreshWorld();
          if (!S.pick) { K.toast('ワールドがありません。先に「シングルプレイ」でワールドを作ってください'); return; }
          const room = ($('mpcr').value || '').trim() || (myName() + 'の部屋');
          N.ui.create({ name: myName(), room, max, worldId: S.pick });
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
    {
      const wl = el('div', { id: 'mpwl' });
      wl.style.cssText = 'display:flex;flex-direction:column;gap:calc(var(--u)*2);max-height:calc(var(--u)*120);overflow-y:auto;min-height:calc(var(--u)*30)';
      screen('mpw',
        el('div', { class: 't' }, 'ワールドを選ぶ'),
        el('div', { class: 'l c' }, 'このワールドで、みんなと遊びます'),
        wl,
        btn('戻る', () => open('mpc')),
      );
    }
    buildStatus();
    buildChat();
    $('mpkc').addEventListener('input', (e) => { // 英数字だけ・大文字にそろえる
      const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (v !== e.target.value) e.target.value = v;
      $('mpkr').style.display = 'none';
    });
  };


  // ---------- 部屋で遊ぶワールドを選ぶ（ホストが持っているワールド）----------
  const worldList = () => (K.worlds ? K.worlds() : []);
  const refreshWorld = () => {
    const ws = worldList();
    if (!ws.some((w) => w.id === S.pick)) S.pick = ws.length ? ws[0].id : null; // 選んでいなければ、いちばん新しく遊んだワールド
    const b = $('mpcw');
    if (b) b.textContent = 'ワールド: ' + (S.pick ? ws.find((w) => w.id === S.pick).name : 'なし');
  };
  const openCreate = () => {
    if (!K.worlds || !K.playWorld) { K.toast('本体（HTML）が古いようです。新しい版を使ってください'); return; }
    refreshWorld();
    open('mpc');
  };
  const fmtDay = (t) => { const d = new Date(t || 0), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '/' + z(d.getMonth() + 1) + '/' + z(d.getDate()); };
  const renderWorlds = () => {
    const box = $('mpwl');
    box.replaceChildren();
    const ws = worldList();
    if (!ws.length) {
      const m = el('div', {}, 'ワールドがありません。先に「シングルプレイ」でワールドを作ってください');
      m.style.cssText = 'color:#a0a0a0;text-align:center;padding:calc(var(--u)*8) 0';
      box.append(m);
      return;
    }
    for (const w of ws) {
      const b = btn((w.id === S.pick ? '● ' : '') + w.name + '　' + (w.mode ? 'サバイバル' : 'クリエイティブ') + '　' + fmtDay(w.played),
        () => { S.pick = w.id; refreshWorld(); open('mpc'); });
      box.append(b);
    }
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
      const m = el('div', {}, '部屋の一覧は準備中です。「コード入力」から入ってください');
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
    if (t === 'mpm' || t === 'mps') closeAll(); else if (t === 'mpt') open('mps'); else if (t === 'mpw') open('mpc'); else open('mpm');
  }, true);


  // =====================================================================
  // B1: 通信（PeerJS）
  //   ホスト … 部屋コードを発行し、PeerJS の仲介サーバーに「komoricraft-コード」で登録して待つ
  //   ゲスト … 同じコードで、そのホストに直接つなぐ
  //   つながった後の通信は、PeerJS が相手どうしを直接つなぐ（ワールドの中身は次のステップ）
  // =====================================================================
  const PEER_URLS = [
    'https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js',
    'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
  ];
  const PREFIX = 'komoricraft-';           // 仲介サーバー上の名前の頭（他のアプリと重ならないように）
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 紛らわしい I O 0 1 は使わない
  const CONNECT_TIMEOUT = 15000;

  // 通信の状態（画面はこれを見て描く）
  const S = {
    role: null,      // null / 'host' / 'guest'
    state: 'idle',   // idle / loading / opening / waiting / connecting / connected / error
    msg: '',         // 状態の説明（失敗の理由など）
    code: '', room: '', max: 4, name: '',
    peer: null, conn: null,       // ゲスト側: ホストへの接続
    guests: new Map(),            // ホスト側: 接続してきた人 id -> {conn, name}
    hostName: '',                 // ゲスト側: ホストの名前
    log: [],                      // チャットの記録 [{text, color}]
    others: new Map(),            // 相手の位置など id -> {name,x,y,z,yaw,pitch,hold,pl,t,cnt,hz,t0}（id: ホスト=0、ゲストは 1 から）
    nextId: 1, myId: null,        // ホストが配る番号 / ゲスト自分の番号
    showNum: false,               // 数値の表示（左上）。ふだんは部屋コードなどだけ
    pick: null, worldName: '',    // 部屋で遊ぶワールド（ホストが選ぶ）
    ready: false,                 // ゲスト: ワールドの準備ができた
    pend: [], out: [],            // ゲスト: 準備前に届いたブロック変更 / 送る予定のブロック変更
    rx: null, pct: 0,             // ゲスト: ワールドの受信（細切れを集める）と進み具合
    onStart: null,                // ワールドの準備ができた時に呼ぶ
    sendCnt: 0, sendT0: 0, sendHz: 0,
    token: 0,                     // 古い処理の結果を無視するための番号
    timer: 0,
  };

  const genCode = () => {
    const a = new Uint8Array(CODE_LEN);
    crypto.getRandomValues(a);
    return Array.from(a, (v) => CODE_CHARS[v % CODE_CHARS.length]).join('');
  };

  let peerLoading = null;
  const loadPeerJS = () => {
    if (window.Peer) return Promise.resolve();
    if (peerLoading) return peerLoading;
    peerLoading = new Promise((ok, ng) => {
      let i = 0;
      const next = () => {
        if (i >= PEER_URLS.length) { peerLoading = null; ng(new Error('load')); return; }
        const sc = document.createElement('script');
        let done = false;
        const fail = () => { if (done) return; done = true; sc.remove(); next(); };
        sc.src = PEER_URLS[i++];
        sc.onload = () => { if (done) return; done = true; window.Peer ? ok() : next(); };
        sc.onerror = fail;
        setTimeout(fail, 10000);
        document.head.append(sc);
      };
      next();
    });
    return peerLoading;
  };

  const setState = (state, msg = '') => { S.state = state; S.msg = msg; renderStatus(); };
  const fail = (msg) => { clearTimeout(S.timer); setState('error', msg); };
  const errText = (e) => {
    const t = e && e.type;
    if (t === 'peer-unavailable') return 'そのコードの部屋は見つかりません（コードや、ホストが部屋を作っているか確認してください）';
    if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed')
      return '仲介サーバーにつながりません（ネットワークを確認してください）';
    if (t === 'browser-incompatible') return 'このブラウザでは通信できません';
    return '接続に失敗しました' + (t ? '（' + t + '）' : '');
  };

  // 今の通信をぜんぶ片づける
  const leave = (quiet) => {
    S.token++;
    clearTimeout(S.timer);
    try { for (const g of S.guests.values()) g.conn.close(); } catch (e) {}
    try { if (S.conn) S.conn.close(); } catch (e) {}
    try { if (S.peer) S.peer.destroy(); } catch (e) {}
    S.peer = S.conn = null;
    S.guests.clear();
    S.role = null; S.code = ''; S.hostName = ''; S.msg = ''; S.log = [];
    S.others.clear(); S.nextId = 1; S.myId = null; S.sendHz = 0;
    S.ready = false; S.pend = []; S.out = []; S.rx = null; S.onStart = null; S.worldName = '';
    S.state = 'idle';
    renderStatus();
    if (!quiet) K.toast('マルチプレイを切断しました');
  };

  const busy = () => {
    if (!S.role) return false;
    K.toast('すでに接続中です。先に切断してください');
    open('mps');
    return true;
  };

  // ---------- ホスト（部屋を作る）----------
  const startHost = async (opt) => {
    if (busy()) return;
    leave(true);
    const my = ++S.token;
    S.role = 'host'; S.name = opt.name; S.room = opt.room; S.max = opt.max; S.log = [];
    S.others.clear(); S.nextId = 1; S.myId = null;
    setState('world');
    open('mps');
    // 1) ホストが選んだワールドで遊び始める（準備ができるまで待つ）
    const started = await new Promise((res) => {
      const to = setTimeout(() => { S.onStart = null; res(false); }, 60000);
      S.onStart = () => { clearTimeout(to); res(true); };
      let okp = 0;
      try { okp = K.playWorld(opt.worldId); } catch (e) { console.error(e); }
      if (!okp) { clearTimeout(to); S.onStart = null; res(false); }
    });
    if (my !== S.token) return;
    if (!started) { fail('ワールドを開けませんでした'); return; }
    S.ready = true;
    try { S.worldName = K.worldMeta().name; } catch (e) {}
    // 2) 通信部品を読み込む
    setState('loading');
    try { await loadPeerJS(); } catch (e) {
      if (my === S.token) fail('通信部品（PeerJS）を読み込めませんでした。ネットワークを確認してください');
      return;
    }
    if (my !== S.token) return;
    setState('opening');

    const tryOpen = (n) => {
      const code = genCode();
      const peer = new Peer(PREFIX + code);
      S.peer = peer;
      peer.on('open', () => {
        if (my !== S.token) return;
        S.code = code;
        setState('waiting');
        K.toast('部屋コード: ' + code);
      });
      peer.on('connection', (c) => { if (my === S.token) onGuest(c, my); });
      peer.on('disconnected', () => { if (my === S.token && !peer.destroyed) try { peer.reconnect(); } catch (e) {} });
      peer.on('error', (e) => {
        if (my !== S.token) return;
        if (e && e.type === 'unavailable-id' && n < 5) { try { peer.destroy(); } catch (x) {} tryOpen(n + 1); return; } // コードがかぶった → 作り直す
        fail(errText(e));
      });
    };
    tryOpen(0);
  };

  const onGuest = (c, my) => {
    const g = { conn: c, name: '', ok: false, ready: false, pend: [] };
    c.on('data', (d) => {
      if (my !== S.token || !d) return;
      if (d.t === 'chat' && g.ok) { // ゲストの発言 → 自分の画面に出し、ほかのゲストへ中継
        const text = cleanText(d.text);
        if (!text) return;
        addChat(g.name, text, false);
        for (const o of S.guests.values()) if (o !== g) try { o.conn.send({ t: 'chat', name: g.name, text }); } catch (e) {}
        return;
      }
      if (d.t === 'pos' && g.ok) { // ゲストの位置 → 記録し、ほかのゲストへ配る
        const c2 = cleanPos(d);
        setOther(g.id, g.name, c2);
        for (const o of S.guests.values()) if (o !== g && o.ready) try { o.conn.send({ t: 'pos', id: g.id, name: g.name, ...c2 }); } catch (e) {}
        return;
      }
      if (d.t === 'blk' && g.ok && g.ready && Array.isArray(d.a)) { // ゲストのブロック変更 → 自分の世界に反映し、ほかのゲストへ配る
        const a = d.a.slice(0, BLK_MAX);
        applyBlocks(a);
        toGuests(a, g);
        return;
      }
      if (d.t === 'ready' && g.ok && !g.ready) { // ゲストのワールドの準備ができた → 溜めていた変更を送って、仲間に入れる
        for (const a of g.pend) try { g.conn.send({ t: 'blk', a }); } catch (e) {}
        g.pend = []; g.ready = true;
        addLog(g.name + ' さんがワールドに入りました', '#a0a0a0');
        K.toast(g.name + ' さんがワールドに入りました');
        renderStatus();
        return;
      }
      if (d.t !== 'hello' || g.ok) return;
      if (S.guests.size >= S.max - 1) { c.send({ t: 'full' }); setTimeout(() => c.close(), 300); return; }
      g.ok = true;
      g.name = cleanName(d.name) || 'プレイヤー';
      g.id = S.nextId++;
      S.guests.set(c.peer, g);
      c.send({ t: 'welcome', name: S.name, room: S.room, max: S.max, id: g.id });
      sendWorld(g, my); // ホストの今のワールドを送る（細切れ）
      K.toast(g.name + ' さんがつながりました');
      addLog(g.name + ' さんが入りました', '#a0a0a0');
      renderStatus();
    });
    c.on('close', () => {
      if (my !== S.token || !S.guests.has(c.peer)) return;
      K.toast(S.guests.get(c.peer).name + ' さんが切断しました');
      addLog(S.guests.get(c.peer).name + ' さんが抜けました', '#a0a0a0');
      const gone = S.guests.get(c.peer);
      S.others.delete(gone.id);
      for (const o of S.guests.values()) if (o !== gone && o.ready) try { o.conn.send({ t: 'bye', id: gone.id }); } catch (e) {}
      S.guests.delete(c.peer);
      renderStatus();
    });
    c.on('error', () => {});
  };

  // ---------- ゲスト（コード入力）----------
  const startGuest = async (opt) => {
    if (busy()) return;
    leave(true);
    const my = ++S.token;
    S.role = 'guest'; S.name = opt.name; S.code = opt.code; S.log = [];
    S.others.clear(); S.myId = null;
    setState('loading');
    open('mps');
    try { await loadPeerJS(); } catch (e) {
      if (my === S.token) fail('通信部品（PeerJS）を読み込めませんでした。ネットワークを確認してください');
      return;
    }
    if (my !== S.token) return;
    setState('connecting');

    const peer = new Peer();
    S.peer = peer;
    S.timer = setTimeout(() => { if (my === S.token && S.state === 'connecting') fail('時間内につながりませんでした（相手のネットワークによっては、つながらないことがあります）'); }, CONNECT_TIMEOUT);
    peer.on('error', (e) => { if (my === S.token) fail(errText(e)); });
    peer.on('open', () => {
      if (my !== S.token) return;
      const c = peer.connect(PREFIX + opt.code, { reliable: true });
      S.conn = c;
      c.on('open', () => { if (my === S.token) c.send({ t: 'hello', name: S.name }); });
      c.on('data', (d) => {
        if (my !== S.token || !d) return;
        if (d.t === 'welcome') {
          clearTimeout(S.timer);
          S.hostName = cleanName(d.name) || 'ホスト';
          S.room = d.room || ''; S.max = d.max || 0; S.myId = d.id;
          S.ready = false; S.pct = 0;
          setState('receiving'); // このあと、ホストのワールドが届く
          addLog('つながりました', '#a0a0a0');
        } else if (d.t === 'wh') { // ワールドの受信開始
          S.rx = { n: Math.min(Math.max(d.n | 0, 0), 100000), parts: [], got: 0, meta: d.meta || {} };
          S.pct = 0; renderStatus();
        } else if (d.t === 'wc') {
          const r = S.rx;
          if (!r || typeof d.s !== 'string') return;
          r.parts[d.i | 0] = d.s; r.got++;
          const pct = r.n ? Math.floor(r.got * 100 / r.n) : 100;
          if (pct !== S.pct) { S.pct = pct; renderStatus(); }
        } else if (d.t === 'we') { // 受信完了 → ワールドを開く
          const r = S.rx; S.rx = null;
          if (!r || r.got !== r.n) { fail('ワールドのデータが途中で切れました'); return; }
          let data = null;
          try { data = JSON.parse(r.parts.join('')); } catch (e) {}
          if (!data || !data.e || !data.p || !data.h) { fail('ワールドのデータを読めませんでした'); return; }
          S.worldName = r.meta.name || '';
          setState('starting');
          S.onStart = () => {
            if (my !== S.token) return;
            S.ready = true;
            for (const a of S.pend) applyBlocks(a); // 準備中に届いていた変更
            S.pend = [];
            setState('connected');
            try { S.conn.send({ t: 'ready' }); } catch (e) {}
            addLog('ワールドに入りました', '#a0a0a0');
            closeAll();
            K.toast('ワールドに入りました。「ゲームに戻る」を押すと始まります', 5000);
          };
          try { K.startShared(data, r.meta); } catch (e) { console.error(e); fail('ワールドを開けませんでした'); }
        } else if (d.t === 'blk') { // ホストから来たブロック変更
          if (!Array.isArray(d.a)) return;
          const a = d.a.slice(0, BLK_MAX);
          if (S.ready) applyBlocks(a); else S.pend.push(a);
        } else if (d.t === 'pos') {
          if (S.ready && d.id !== S.myId) setOther(d.id, cleanName(d.name) || '?', cleanPos(d));
        } else if (d.t === 'bye') {
          S.others.delete(d.id);
        } else if (d.t === 'chat') {
          const text = cleanText(d.text);
          if (text) addChat(cleanName(d.name) || '?', text, false);
        } else if (d.t === 'full') {
          fail('その部屋は満員です');
        }
      });
      c.on('close', () => {
        if (my !== S.token || S.state === 'error') return;
        clearTimeout(S.timer);
        S.others.clear();
        setState('error', S.ready ? 'ホストとの接続が切れました（ワールドはそのまま遊べますが、共有はされません）' : '部屋との接続が切れました');
        K.toast('ホストとの接続が切れました');
      });
      c.on('error', () => { if (my === S.token) fail('接続に失敗しました'); });
    });
  };


  // ---------- チャット ----------
  const cleanText = (s) => (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim().slice(0, 100);

  const renderLog = () => {
    const box = $('mptl');
    if (!box) return;
    box.replaceChildren();
    for (const l of S.log) {
      const d = el('div', {}, l.text);
      d.style.color = l.color;
      box.append(d);
    }
    box.scrollTop = box.scrollHeight;
  };
  const addLog = (text, color = '#fff') => {
    S.log.push({ text, color });
    if (S.log.length > 30) S.log.shift();
    renderLog();
  };
  const addChat = (name, text, mine) => {
    addLog(name + ': ' + text, mine ? '#9fd' : '#fff');
    if (!mine && !$('mpt').classList.contains('show')) K.toast(name + ': ' + text); // 画面を閉じていても気づける
  };

  const canChat = () => (S.role === 'host' && S.guests.size > 0) || (S.role === 'guest' && S.state === 'connected');
  const sendChat = (raw) => {
    const text = cleanText(raw);
    if (!text) return false;
    if (!canChat()) { K.toast('つながってから送れます'); return false; }
    const msg = { t: 'chat', name: S.name, text };
    try {
      if (S.role === 'host') { for (const g of S.guests.values()) g.conn.send(msg); }
      else S.conn.send(msg);
    } catch (e) { K.toast('送れませんでした'); return false; }
    addChat(S.name, text, true);
    return true;
  };

  const buildChat = () => {
    const log = el('div', { id: 'mptl' });
    log.style.cssText = 'height:calc(var(--u)*72);overflow-y:auto;text-align:left;font-size:calc(var(--u)*7);line-height:1.5;padding:calc(var(--u)*3);background:rgba(0,0,0,.45);word-break:break-all';
    const send = () => { const i = $('mpti'); if (sendChat(i.value)) i.value = ''; };
    screen('mpt',
      el('div', { class: 't' }, 'チャット'),
      log,
      input('mpti', { maxlength: '100', placeholder: 'メッセージ（Enterで送信）' }),
      row(
        btn('送信', send),
        btn('こんにちは', () => sendChat('こんにちは')),
      ),
      btn('戻る', () => open('mps')),
    );
    // Enter で送信。空のまま Enter なら入力を終える（矢印キーのポインターが動かせる）
    $('mpti').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      if ($('mpti').value.trim()) send(); else $('mpti').blur();
    });
  };


  // ---------- C1: 位置・向き・持ち物の送受信（数値で確認）----------
  const SEND_HZ = 15;                 // 1 秒に送る回数（10〜20）
  const SEND_EVERY = 1 / SEND_HZ;
  const r2 = (v) => Math.round(v * 100) / 100;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const num = (v) => (typeof v === 'number' && isFinite(v) ? Math.max(-1e6, Math.min(1e6, v)) : 0);
  const cleanPos = (d) => ({ x: num(d.x), y: num(d.y), z: num(d.z), yaw: num(d.yaw), pitch: num(d.pitch), hold: num(d.hold) | 0, pl: d.pl ? 1 : 0 });

  const setOther = (id, name, c) => {
    const now = performance.now();
    let o = S.others.get(id);
    if (!o) { o = { cnt: 0, hz: 0, t0: now }; S.others.set(id, o); }
    Object.assign(o, c, { name, t: now });
    o.cnt++;
  };

  const syncActive = () => (S.role === 'host' && S.guests.size > 0) || (S.role === 'guest' && S.state === 'connected' && S.ready);
  const myState = () => ({
    x: r2(K.p.x), y: r2(K.p.y), z: r2(K.p.z),
    yaw: r3(K.yaw), pitch: r3(K.pitch),
    hold: (K.hold | 0) || 0, pl: K.play ? 1 : 0,
  });

  const sendPos = () => {
    const c = myState();
    try {
      if (S.role === 'host') {
        const msg = { t: 'pos', id: 0, name: S.name, ...c };
        for (const g of S.guests.values()) if (g.ready) g.conn.send(msg);
      } else if (S.conn) {
        S.conn.send({ t: 'pos', ...c });
      }
    } catch (e) { return; }
    S.sendCnt++;
  };


  // ---------- D1: ワールドの受け渡し・ブロックの同期 ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const BLK_MAX = 4000;   // 1 回のメッセージで運ぶ数値の上限（4 つで 1 ブロック → 1000 ブロック）

  // ホスト: 今のワールドを細切れにして 1 人のゲストへ送る
  const sendWorld = async (g, my) => {
    try {
      const meta = K.worldMeta();
      const d = K.worldData();
      d.p = [d.p[0] + 1, d.p[1], d.p[2], d.p[3], d.p[4]]; // ゲストはホストのすぐ隣から始める
      d.sv = 0;                                           // ホストの持ち物・体力などはゲストに渡さない（サバイバルは手ぶらで始まる）
      const json = JSON.stringify(d);
      const SIZE = 16000, n = Math.ceil(json.length / SIZE);
      g.conn.send({ t: 'wh', n, size: json.length, meta: { name: meta.name, gv: meta.gv, mode: meta.mode } });
      for (let i = 0; i < n; i++) {
        if (my !== S.token || g.conn.open === false) return;
        while (g.conn.dataChannel && g.conn.dataChannel.bufferedAmount > 1e6) await sleep(20); // 送りすぎない
        g.conn.send({ t: 'wc', i, s: json.slice(i * SIZE, (i + 1) * SIZE) });
        if (i % 8 === 7) await sleep(8);
      }
      g.conn.send({ t: 'we' });
    } catch (e) { console.error(e); }
  };

  // 相手のブロック変更を自分の世界に反映する（送り返されない）
  const applyBlocks = (a) => {
    for (let i = 0; i + 3 < a.length; i += 4) {
      const x = a[i], y = a[i + 1], z = a[i + 2], v = a[i + 3];
      if (![x, y, z, v].every((n) => Number.isInteger(n))) continue;
      if (Math.abs(x) > 1e6 || Math.abs(z) > 1e6 || y < 0 || y > 4095 || v < 0 || v > 65535) continue;
      try { K.setBlock(x, y, z, v); } catch (e) { console.error(e); }
    }
  };

  // ホスト: ブロック変更を（except 以外の）ゲストへ。準備中のゲストには溜めておく
  const toGuests = (a, except) => {
    for (const o of S.guests.values()) {
      if (o === except || !o.ok) continue;
      if (o.ready) { try { o.conn.send({ t: 'blk', a }); } catch (e) {} }
      else if (o.pend.length < 500) o.pend.push(a);
    }
  };

  // 自分のブロック変更を、まとめて送る（毎フレーム 1 回）
  const flushBlocks = () => {
    if (!S.out.length) return;
    const all = S.out; S.out = [];
    for (let i = 0; i < all.length; i += BLK_MAX) {
      const a = all.slice(i, i + BLK_MAX);
      if (S.role === 'host') toGuests(a, null);
      else if (S.conn) { try { S.conn.send({ t: 'blk', a }); } catch (e) {} }
    }
  };

  // 左上の数値表示
  let ov = null;
  const itemLabel = (id) => {
    if (!id) return 'なし';
    let n = '';
    try { n = K.holdName ? K.holdName(id) : ''; } catch (e) {}
    return (n || '?') + '(#' + id + ')';
  };
  const f = (v, w) => String(v.toFixed ? v.toFixed(w) : v);
  const deg = (r) => (r * 180 / Math.PI).toFixed(1);
  const line = (name, c, extra) =>
    name + '\n  位置 x ' + f(c.x, 2) + '  y ' + f(c.y, 2) + '  z ' + f(c.z, 2) +
    '\n  向き 左右 ' + deg(c.yaw) + '°  上下 ' + deg(c.pitch) + '°' +
    '\n  持ち物 ' + itemLabel(c.hold) + extra;

  const renderOverlay = () => {
    if (!ov) {
      ov = el('pre', { id: 'mpd' });
      ov.style.cssText = 'position:fixed;left:calc(var(--u)*2);top:calc(var(--u)*2);z-index:5;margin:0;pointer-events:none;' +
        'background:rgba(0,0,0,.6);color:#fff;padding:calc(var(--u)*2) calc(var(--u)*3);font:calc(var(--u)*5)/1.4 monospace;white-space:pre;display:none;border-radius:2px';
      document.body.append(ov);
    }
    // 遊んでいる間の左上の表示: ホストは部屋コードと人数、ゲストはホストの名前。数値は「数値表示」を ON にした時だけ
    const on = S.role && (S.state === 'waiting' || (S.state === 'connected' && S.ready));
    if (!on) { ov.style.display = 'none'; return; }
    let t = S.role === 'host'
      ? '部屋コード ' + S.code + '　' + (1 + S.guests.size) + '人で遊んでいます'
      : 'ホスト ' + S.hostName + ' の部屋　' + (1 + S.others.size) + '人で遊んでいます';
    if (S.showNum && syncActive()) {
      const now = performance.now();
      t += '\n\n位置の送受信　送信 ' + S.sendHz + '回/秒\n\n' + line('自分（' + S.name + '）', myState(), '');
      for (const o of S.others.values()) {
        if (now - o.t0 >= 1000) { o.hz = Math.round(o.cnt * 1000 / (now - o.t0)); o.cnt = 0; o.t0 = now; }
        const age = Math.max(0, Math.round(now - o.t));
        t += '\n\n' + line(o.name, o, '\n  受信 ' + o.hz + '回/秒　' + age + 'ms 前');
      }
      if (!S.others.size) t += '\n\n（相手からの数値を待っています）';
    }
    ov.textContent = t;
    ov.style.display = 'block';
  };

  let accSend = 0, accOv = 0;
  const syncTick = (dt) => {
    accOv += dt;
    if (accOv >= 0.2) { accOv = 0; renderOverlay(); }
    if (!syncActive()) { accSend = 0; return; }
    const now = performance.now();
    if (now - S.sendT0 >= 1000) { S.sendHz = Math.round(S.sendCnt * 1000 / (now - S.sendT0)); S.sendCnt = 0; S.sendT0 = now; }
    flushBlocks();
    accSend += dt;
    if (accSend >= SEND_EVERY) { accSend %= SEND_EVERY; sendPos(); }
  };

  // ---------- 接続の状態を見せる画面 ----------
  const buildStatus = () => {
    const code = el('div', { id: 'mpsc' });
    code.style.cssText = 'text-align:center;font-size:calc(var(--u)*16);letter-spacing:.15em;color:#ffd75e;min-height:calc(var(--u)*20)';
    const st = el('div', { id: 'mpss' });
    st.style.cssText = 'text-align:center;font-size:calc(var(--u)*9);line-height:1.5;min-height:calc(var(--u)*14)';
    const info = el('div', { id: 'mpsi', class: 'l c' });
    info.style.cssText += ';white-space:normal;text-align:center';
    const pl = el('div', { id: 'mpsp' });
    pl.style.cssText = 'text-align:center;line-height:1.6;min-height:calc(var(--u)*16)';
    screen('mps',
      el('div', { class: 't' }, 'つながり'),
      code, st, info, pl,
      btn('コードをコピー', copyCode, 'mpscp'),
      row(
        btn('チャット', () => { if (canChat()) { renderLog(); open('mpt'); } else K.toast('つながってから使えます'); }),
        btn('', () => { S.showNum = !S.showNum; numLabel(); renderOverlay(); }, 'mpsn'),
      ),
      row(
        btn('閉じる', closeAll),
        btn('切断', () => { leave(); closeAll(); }),
      ),
    );
  };

  const copyCode = () => {
    if (!S.code) return;
    try { navigator.clipboard.writeText(S.code).then(() => K.toast('コードをコピーしました'), () => K.toast('コピーできませんでした')); }
    catch (e) { K.toast('コピーできませんでした'); }
  };

  const numLabel = () => { const b = $('mpsn'); if (b) b.textContent = '数値表示: ' + (S.showNum ? 'ON' : 'OFF'); };
  const renderStatus = () => {
    if (!$('mps')) return;
    numLabel();
    const host = S.role === 'host', n = S.guests.size;
    const line = { // [表示, 色]
      idle:       ['接続していません', '#a0a0a0'],
      world:      ['ワールドを読み込み中…', '#ffd75e'],
      loading:    ['通信部品を読み込み中…', '#ffd75e'],
      receiving:  ['ワールドを受け取り中… ' + S.pct + '%', '#ffd75e'],
      starting:   ['ワールドを開いています…', '#ffd75e'],
      opening:    ['部屋を準備中…', '#ffd75e'],
      waiting:    n ? ['● つながりました（あなた＋' + n + '人）', '#6f6'] : ['○ 友だちを待っています', '#ffd75e'],
      connecting: ['部屋につなぎ中…', '#ffd75e'],
      connected:  ['● つながりました！', '#6f6'],
      error:      ['× ' + S.msg, '#f66'],
    }[S.state];
    const st = $('mpss');
    st.textContent = line[0];
    st.style.color = line[1];
    $('mpsc').textContent = S.code && S.state !== 'error' ? S.code : '';
    $('mpscp').style.display = host && S.code && S.state !== 'error' ? '' : 'none';

    let info = '';
    if (host && S.code && S.state !== 'error') info = '部屋「' + S.room + '」　ワールド「' + S.worldName + '」　最大 ' + S.max + ' 人　このコードを友だちに教えてください';
    if (S.role === 'guest' && (S.state === 'connected' || S.state === 'receiving' || S.state === 'starting')) info = 'ホスト: ' + S.hostName + (S.room ? '　部屋「' + S.room + '」' : '') + (S.worldName ? '　ワールド「' + S.worldName + '」' : '');
    if (S.role === 'guest' && S.state === 'connecting') info = 'コード: ' + S.code;
    $('mpsi').textContent = info;

    const pl = $('mpsp');
    pl.replaceChildren();
    const names = [];
    if (host && (S.state === 'waiting')) { names.push(S.name + '（ホスト）'); for (const g of S.guests.values()) names.push(g.name); }
    if (S.role === 'guest' && S.state !== 'error') { names.push(S.hostName + '（ホスト）', S.name + '（あなた）'); }
    for (const nm of names) pl.append(el('div', {}, nm));
  };

  // ---------- 本体との接続 ----------
  build();
  N.ui.create = startHost;
  N.ui.code = startGuest;
  renderStatus();
  N.menu = () => open(S.role ? 'mps' : 'mpm'); // 本体のメニュー「マルチプレイ」から呼ばれる（接続中なら状態の画面）

  N.tick = syncTick; // 毎フレーム呼ばれる（位置などの送信・ブロック変更の送信・左上の表示）
  // 自分がブロックを変えた → 送る予定に入れる（相手の変更を反映した分は、本体が知らせてこない）
  N.onBlock = (x, y, z, v, oldV) => { if (syncActive() && S.out.length < 40000) S.out.push(x, y, z, v); };
  // ワールドの準備ができた（ホスト: 部屋を作る時 / ゲスト: ワールドを受け取った後）
  N.onStart = () => { const f = S.onStart; S.onStart = null; if (f) f(); };
  // 「タイトル画面に戻る」を押した → 切断する
  N.onQuit = () => { if (S.role) leave(); };

  // 遊んでいる間も開けるように、一時停止の画面に「マルチプレイ」ボタンを足す
  {
    const bk = $('back');
    if (bk && !$('mpp')) {
      const b = el('button', { class: 'b', id: 'mpp' }, 'マルチプレイ');
      b.onclick = () => { beep(); open(S.role ? 'mps' : 'mpm'); };
      bk.before(b);
    }
  }
})();
