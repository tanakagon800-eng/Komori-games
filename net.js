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
// ステップ E1（仕上げ）:
//   ・相手の姿を 3D で出す（体・頭の向き・歩く足・腕を振る・持っている物・頭の上の名前）。届いた位置へなめらかに動かす
//   ・時刻の同期（ホストが 5 秒ごとに配る。だれかがベッドで寝て朝になったら、全員が朝になる）{ t:'time', tod }
//   ・「部屋に入る」は、前に入った部屋（コード）の一覧。押すとそのコードでつなぐ
//   ・ゲーム中に T キーでチャット。届いた発言は画面の左下にしばらく出る
//   ・左上の表示は座標の表示（#hud）と重ならない位置に出す
// ステップ F1: モブ・落ちているアイテム・かまど・プレイヤーどうしの攻撃（どれも「ホストが正」）
//   モブ … （G1 で変更）だれでも自分のまわりにモブを出して動かす。様子は 1 秒に 10 回
//          ゲスト → ホスト { t:'mob', a:[[番号,種類,x,y,z,向き,合図,羊毛,声,体力]...] } → ホストがほかのゲストへ { t:'mob', o:動かしている人, a }
//          ホスト自身のモブも { t:'mob', o:0, a } で配る。番号は「動かしている人の番号 × 1000000 + その人の中の番号」
//          攻撃は { t:'matk', n,dmg,kx,kz } を、そのモブを動かしている人へ（ホストが中継）。ゾンビはいちばん近いプレイヤーを追いかける
//          動かしていた人が抜けたら、ホスト（ホストが抜けたらゲスト）が引き継ぐ。モブはホストのセーブデータに入る
//   攻撃 … { t:'hit', to,dmg,kx,kz,c } を相手へ（ゲストどうしはホストが中継）。ゾンビのパンチも同じ
//   アイテム … ホストが番号を付けて { t:'dadd' / 'ddel' / 'dn' } で配る。ゲストが落とす時は 'dreq'、拾う時は 'dpick' → 'dgive'
//   かまど … ホストが動かし、変わった所を { t:'furn', k, F } で配る。ゲストが中身を変えたら同じ形でホストへ
// ステップ H1: チェスト（中身はホストが正）
//   ホスト → ゲスト: 変わったチェストを { t:'chest', k:"x,y,z", s:[27マス] } で配る（1 秒に 10 回まで）
//   ゲストが開く → { t:'cget', k:[キー] }、ゲストが中身を変える → { t:'cedit', id, b:{キー: 変える前}, a:{キー: 変えた後} }
//   ホストは「変える前」が自分の中身と同じ時だけ受け入れて { t:'cack', id }。違えば（同時にだれかが触った）{ t:'crej', id, s:{キー: 今の中身} } で断り、
//   ゲストはその操作を元に戻す（持ち物・つかんでいる物も）→ 同じアイテムが 2 人の手に入って増えることがない
//   ふたの動き: 位置の送受信 pos に「開いているチェスト」ck を入れ、みんなの画面でふたを開ける
// ステップ I1（release 1.2.2）: プレイヤーID と、ゲストの持ち物の保存
//   プレイヤーID … 初めて起動した時に、鍵のペア（ECDSA P-256）をブラウザの中で作る。公開する鍵から作った「KC-xxxx-xxxx-xxxx」が ID。
//                 画面に出すだけで、書き換える欄は無い。秘密の鍵はこの端末から出さない（書き出したファイルを除く）
//   入室の確認 … ゲスト → ホスト { t:'hello', name, pub }、ホスト → ゲスト { t:'welcome', …, ch:問題, wk:ワールドの名札 }
//                ゲストが「komoricraft-auth|部屋コード|問題」に署名して { t:'auth', sg } → ホストが確かめてからワールドを送る（なりすまし防止）
//   持ち物の保存 … ゲストが自分の持ち物・位置・体力などを JSON にし、秘密の鍵で署名して { t:'gsave', pl, sg } でホストへ（変わった時に数秒ごと・抜ける時）
//                ホストは署名を確かめてワールドのセーブデータ（gp）に預かるだけ。中身を 1 文字でも変えると署名が合わなくなる
//                次に入った時、ホストはワールドと一緒に預かった記録 gr を送る。ゲストは自分の鍵で確かめ、
//                書き換えられていたら使わない。この端末にも同じ記録を残していて、番号 n が新しい方を使う（古い記録に戻す「巻き戻し」も防ぐ）
// ステップ I2（release 1.3）: 不具合の修正
//   ・仲介サーバーとの線が切れても、つながっている相手とはそのまま遊び続ける（前はゲストの送信が止まり、落としたアイテムが消えることがあった）
//   ・ゲストが切れた後の片づけ（N.guest など）を必ず行う
//   ・ワールドを送っている途中でゲストが切れたら、送るのをやめる
//   ・読み込み中のゲストに送るブロック変更を捨てない（多すぎる時は、入り直してもらう）
//   ・つながっている間は、プレイヤーIDを置き換えられない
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
    list:   () => [],                                                  // 部屋の一覧（E1 で「最近入った部屋」に差し替え）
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

  // ---------- プレイヤーID（鍵のペア）----------
  const KEY_PID = 'komoricraft-pid', KEY_GPL = 'komoricraft-gpl';
  const CS = (() => { try { return window.isSecureContext !== false && window.crypto && crypto.subtle ? crypto.subtle : null; } catch (e) { return null; } })();
  const EC = { name: 'ECDSA', namedCurve: 'P-256' }, SG = { name: 'ECDSA', hash: 'SHA-256' };
  const b64 = (buf) => { const u = new Uint8Array(buf); let t = ''; for (let i = 0; i < u.length; i++) t += String.fromCharCode(u[i]); return btoa(t); };
  const unb64 = (t) => { const s = atob(t), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  const utf8 = (t) => new TextEncoder().encode(t);
  const fpOf = async (pubB64) => { // 公開する鍵 → 「KC-xxxx-xxxx-xxxx」
    const h = new Uint8Array(await CS.digest('SHA-256', unb64(pubB64)));
    const x = [...h.slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    return 'KC-' + x.slice(0, 4) + '-' + x.slice(4, 8) + '-' + x.slice(8, 12);
  };
  const pubKeyOf = (pubB64) => CS.importKey('raw', unb64(pubB64), EC, false, ['verify']);
  const verify = async (key, sgB64, text) => { try { return await CS.verify(SG, key, unb64(sgB64), utf8(text)); } catch (e) { return false; } };
  let PID = null;      // { pub, fp, priv:CryptoKey, pubKey:CryptoKey, jwk }
  let pidP = null;     // 読み込み中の Promise
  const pidFrom = async (o) => {
    if (!o || typeof o.pub !== 'string' || !o.priv || typeof o.priv !== 'object') throw new Error('bad');
    const priv = await CS.importKey('jwk', o.priv, EC, true, ['sign']);
    const pubKey = await pubKeyOf(o.pub);
    const test = 'komoricraft-pidtest'; // 2 つの鍵がペアかどうかを確かめる
    const sg = b64(await CS.sign(SG, priv, utf8(test)));
    if (!(await verify(pubKey, sg, test))) throw new Error('mismatch');
    return { pub: o.pub, fp: await fpOf(o.pub), priv, pubKey, jwk: o.priv };
  };
  const loadPid = () => pidP || (pidP = (async () => {
    if (!CS) return null;
    try {
      let o = null;
      try { o = JSON.parse(localStorage.getItem(KEY_PID)); } catch (e) {}
      if (o) try { PID = await pidFrom(o); return PID; } catch (e) { console.error(e); }
      const kp = await CS.generateKey(EC, true, ['sign', 'verify']); // 初めて: 鍵のペアを作る
      const pub = b64(await CS.exportKey('raw', kp.publicKey));
      const jwk = await CS.exportKey('jwk', kp.privateKey);
      try { localStorage.setItem(KEY_PID, JSON.stringify({ v: 1, pub, priv: jwk })); } catch (e) {}
      PID = { pub, fp: await fpOf(pub), priv: kp.privateKey, pubKey: kp.publicKey, jwk };
      return PID;
    } catch (e) { console.error(e); return null; }
  })());
  const signText = async (text) => b64(await CS.sign(SG, PID.priv, utf8(text)));
  // この端末に残す、自分の持ち物の記録 { ワールドの名札: {pl, sg} }
  const gplAll = () => { try { const o = JSON.parse(localStorage.getItem(KEY_GPL)); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } };
  const plOf = (r) => { try { const o = JSON.parse(r.pl); return o && typeof o === 'object' ? o : null; } catch (e) { return null; } };
  const gplSet = (wk, rec) => {
    const all = gplAll(); all[wk] = rec;
    const ks = Object.keys(all);
    if (ks.length > 60) { ks.sort((a, b) => ((plOf(all[a]) || {}).t || 0) - ((plOf(all[b]) || {}).t || 0)); for (const k of ks.slice(0, ks.length - 60)) delete all[k]; }
    try { localStorage.setItem(KEY_GPL, JSON.stringify(all)); } catch (e) {}
  };
  // 自分の鍵で署名を確かめ、中身を返す（合わなければ null）
  const openRec = async (r) => {
    if (!r || typeof r.pl !== 'string' || typeof r.sg !== 'string' || r.pl.length > 200000) return null;
    if (!(await verify(PID.pubKey, r.sg, r.pl))) return null;
    const o = plOf(r);
    return o && o.id === PID.fp && Number.isInteger(o.n) ? o : null;
  };
  // ID の書き出し（鍵と、この端末の持ち物の記録）と読み込み
  const exportPid = () => {
    if (!PID) { K.toast('この環境ではプレイヤーIDを使えません'); return; }
    const data = JSON.stringify({ komoricraft: 'playerid', v: 1, fp: PID.fp, pub: PID.pub, priv: PID.jwk, gpl: gplAll() });
    const a = el('a', { href: URL.createObjectURL(new Blob([data], { type: 'application/json' })), download: 'komoricraft-' + PID.fp + '.json' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    K.toast('プレイヤーIDを書き出しました。ほかの人には渡さないでください', 5000);
  };
  let pidPend = null; // 読み込んだけれど、まだ置き換えていない ID
  const importPid = async (file) => {
    pidPend = null; showPid();
    try {
      const o = JSON.parse(await file.text());
      if (!o || o.komoricraft !== 'playerid') throw new Error('kind');
      const np = await pidFrom(o);
      pidPend = { np, gpl: o.gpl && typeof o.gpl === 'object' && !Array.isArray(o.gpl) ? o.gpl : {} };
      showPid();
    } catch (e) { console.error(e); K.toast('プレイヤーIDのファイルを読めませんでした'); }
  };
  const applyPid = () => {
    if (S.role) { K.toast('マルチプレイ中はIDを置き換えられません。先に切断してください', 4000); return; } // 署名の鍵が途中で変わると、持ち物を預けられなくなる
    const q = pidPend; pidPend = null;
    if (!q) return;
    try { localStorage.setItem(KEY_PID, JSON.stringify({ v: 1, pub: q.np.pub, priv: q.np.jwk })); } catch (e) { K.toast('保存できませんでした'); showPid(); return; }
    const all = gplAll(); // 持ち物の記録は、番号 n が新しい方を残す
    for (const wk in q.gpl) { const a = plOf(q.gpl[wk]), b = all[wk] && plOf(all[wk]); if (a && Number.isInteger(a.n) && (!b || a.id !== b.id || a.n > b.n)) all[wk] = q.gpl[wk]; }
    try { localStorage.setItem(KEY_GPL, JSON.stringify(all)); } catch (e) {}
    PID = q.np; pidP = Promise.resolve(PID);
    showPid();
    K.toast('プレイヤーIDを ' + PID.fp + ' に戻しました', 5000);
  };
  const showPid = () => {
    const t = $('mpid'), c = $('mpidc');
    if (!t) return;
    t.textContent = PID ? PID.fp : CS ? '準備中…' : 'この環境では使えません（https か localhost で開いてください）';
    if (c) {
      c.style.display = pidPend ? '' : 'none';
      if (pidPend) $('mpidq').textContent = (PID && pidPend.np.fp === PID.fp ? '同じIDです。持ち物の記録だけ取り込みます' : pidPend.np.fp + ' に置き換えます（今のIDは消えます）');
    }
  };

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
      label('プレイヤーID（自分では変えられません）'),
      el('div', { class: 'l c', id: 'mpid', style: 'font-family:monospace;letter-spacing:1px;user-select:all' }, '準備中…'),
      row(btn('IDを書き出す', exportPid), btn('IDを読み込む', () => $('mpidf').click())),
      el('div', { id: 'mpidc', style: 'display:none' }, el('div', { class: 'l c', id: 'mpidq', style: 'white-space:normal;max-width:100%' }, ''), row(btn('置き換える', applyPid), btn('やめる', () => { pidPend = null; showPid(); }))),
      btn('部屋を作る', () => { saveName(cleanName($('mpn').value)); openCreate(); }),
      btn('部屋に入る', () => { saveName(cleanName($('mpn').value)); renderList(); open('mpj'); }),
      btn('コード入力', () => { saveName(cleanName($('mpn').value)); $('mpkr').style.display = 'none'; open('mpk'); }),
      btn('戻る', closeAll),
    );
    $('mpn').value = loadName();
    {
      const f = el('input', { type: 'file', id: 'mpidf', accept: '.json,application/json', style: 'display:none' });
      f.onchange = () => { const x = f.files && f.files[0]; f.value = ''; if (x) importPid(x); };
      document.body.append(f);
    }
    loadPid().then(showPid);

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
      el('div', { class: 'l c' }, '前に入った部屋（ホストが同じ部屋を開いている時だけ入れます）'),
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
      const m = el('div', {}, 'まだ入った部屋がありません。はじめは「コード入力」から入ってください（入った部屋はここに残ります）');
      m.style.cssText = 'color:#a0a0a0;text-align:center;padding:calc(var(--u)*8) 0';
      box.append(m);
      return;
    }
    for (const r of rooms) {
      box.append(btn((r.room || '部屋') + '　' + r.code + (r.host ? '　' + r.host : ''), () => N.ui.join(r)));
    }
  };

  // ---------- Esc で 1 つ戻る / 閉じる（本体の Esc より先に処理）----------
  addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || e.isComposing) return;
    const t = topOpen();
    if (!t) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (t === 'mpm' || t === 'mps') closeAll(); else if (t === 'mpt') { if (chatFromGame) { chatFromGame = false; closeAll(); } else open('mps'); } else if (t === 'mpw') open('mpc'); else open('mpm');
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
  const NET_ERR = ['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected']; // 仲介サーバーとの線のエラー（相手との直接の線とは別）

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
    wk: '', seq: 0,               // I1: ワールドの名札（ホストのID/ワールドの番号）・ゲストの持ち物の記録の番号
    lastSv: '', svT: 0, saving: false, rmsg: '',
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
    try { for (const g of S.guests.values()) { clearTimeout(g.at); g.conn.close(); } } catch (e) {}
    if (S.role === 'guest' && S.ready && S.state === 'connected' && S.wk && S.conn) { // I1: 抜ける前に、今の持ち物を預けてから切る
      const c = S.conn, pe = S.peer, end = () => { try { c.close(); } catch (e) {} try { pe.destroy(); } catch (e) {} };
      const to = setTimeout(end, 2500);
      guestSave(c, true).finally(() => { clearTimeout(to); setTimeout(end, 400); });
      S.conn = S.peer = null;
    }
    try { if (S.conn) S.conn.close(); } catch (e) {}
    try { if (S.peer) S.peer.destroy(); } catch (e) {}
    S.peer = S.conn = null;
    S.guests.clear();
    S.role = null; S.code = ''; S.hostName = ''; S.msg = ''; S.log = [];
    S.others.clear(); S.nextId = 1; S.myId = null; S.sendHz = 0;
    S.ready = false; S.pend = []; S.out = []; S.rx = null; S.onStart = null; S.worldName = '';
    S.wk = ''; S.seq = 0; S.lastSv = ''; S.rmsg = '';
    S.state = 'idle';
    N.guest = 0; N.hosting = 0;
    clearAvatars();
    sentF.clear(); fEdit.clear(); lastMob = ''; cPend = [];
    try { if (K.mobAdopt) K.mobAdopt(null); } catch (e) {} // ほかの人が動かしていたモブは、自分が引き継ぐ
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
    await loadPid(); // ゲストの持ち物を預かるための「ワールドの名札」= ホストのID / ワールドの番号
    if (my !== S.token) return;
    S.wk = PID && K.gpGet ? PID.fp + '/' + opt.worldId : '';
    // 2) 通信部品を読み込む
    setState('loading');
    try { await loadPeerJS(); } catch (e) {
      if (my === S.token) fail('通信部品（PeerJS）を読み込めませんでした。ネットワークを確認してください');
      return;
    }
    if (my !== S.token) return;
    setState('opening');

    // 同じワールドで部屋を作る時は、前と同じコードを使う（ゲストの「部屋に入る」一覧から、そのまま入れる）
    const KEY_CODES = 'komoricraft-mpcodes';
    const codes = (() => { try { return JSON.parse(localStorage.getItem(KEY_CODES)) || {}; } catch (e) { return {}; } })();
    const tryOpen = (n) => {
      const old = codes[opt.worldId];
      const code = n === 0 && typeof old === 'string' && new RegExp('^[' + CODE_CHARS + ']{' + CODE_LEN + '}$').test(old) ? old : genCode();
      const peer = new Peer(PREFIX + code);
      S.peer = peer;
      peer.on('open', () => {
        if (my !== S.token) return;
        S.code = code;
        codes[opt.worldId] = code;
        try { localStorage.setItem(KEY_CODES, JSON.stringify(codes)); } catch (e) {}
        setState('waiting');
        K.toast('部屋コード: ' + code);
      });
      peer.on('connection', (c) => { if (my === S.token) onGuest(c, my); });
      peer.on('disconnected', () => { if (my === S.token && !peer.destroyed) try { peer.reconnect(); } catch (e) {} });
      peer.on('error', (e) => {
        if (my !== S.token) return;
        if (e && e.type === 'unavailable-id' && n < 6) { try { peer.destroy(); } catch (x) {} tryOpen(n + 1); return; } // コードがかぶった → 作り直す
        if (S.code && NET_ERR.includes(e && e.type)) return; // 部屋を開いた後に仲介サーバーが切れただけ → 'disconnected' でつなぎ直す（入っている人とはそのまま遊べる）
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
      if (g.ok && g.ready && hostRecv(g, d)) return; // F1: モブ・アイテム・かまど・攻撃
      if (d.t === 'time' && g.ok && g.ready) { // ゲストが寝て朝になった → 自分の時刻も合わせて、みんなへ
        setTod(d.tod);
        sendTime();
        return;
      }
      if (d.t === 'ready' && g.ok && !g.ready) { // ゲストのワールドの準備ができた → 溜めていた変更を送って、仲間に入れる
        for (const a of g.pend) try { g.conn.send({ t: 'blk', a }); } catch (e) {}
        g.pend = []; g.pendN = 0; g.ready = true;
        try { g.conn.send({ t: 'time', tod: K.tod }); } catch (e) {}
        sendAllTo(g); // 今落ちているアイテム・かまど・モブ
        addLog(g.name + ' さんがワールドに入りました', '#a0a0a0');
        K.toast(g.name + ' さんがワールドに入りました');
        renderStatus();
        return;
      }
      if (d.t === 'auth' && g.ok && g.auth === 1 && typeof d.sg === 'string') { // I1: ゲストが問題に署名してきた → 確かめてからワールドを送る
        g.auth = 2;
        (async () => {
          let ok = false, fp = '', key = null;
          try { key = await pubKeyOf(g.pub); fp = await fpOf(g.pub); ok = await verify(key, d.sg, 'komoricraft-auth|' + S.code + '|' + g.ch); } catch (e) {}
          if (my !== S.token || !S.guests.has(c.peer)) return;
          if (!ok) { try { c.send({ t: 'authfail' }); } catch (e) {} setTimeout(() => c.close(), 300); return; }
          for (const o of S.guests.values()) if (o !== g && o.fp === fp) { try { c.send({ t: 'dupid' }); } catch (e) {} setTimeout(() => c.close(), 300); return; }
          clearTimeout(g.at);
          g.fp = fp; g.pubKey = key; g.auth = 3;
          sendWorld(g, my);
        })();
        return;
      }
      if (d.t === 'gsave' && g.ok && g.auth === 3 && typeof d.pl === 'string' && typeof d.sg === 'string' && d.pl.length < 200000) { // I1: ゲストの持ち物の記録 → 署名が本物なら預かる（ホストは中身を変えられない）
        const pl = d.pl, sg = d.sg;
        (async () => {
          if (!(await verify(g.pubKey, sg, pl)) || my !== S.token) return;
          const o = plOf({ pl });
          if (!o || o.id !== g.fp || o.w !== S.wk || !Number.isInteger(o.n)) return;
          const old = K.gpGet(g.fp), on = old ? (plOf(old) || {}).n : -1;
          if (!(o.n > (Number.isInteger(on) ? on : -1))) return;
          K.gpSet(g.fp, { pl, sg });
        })();
        return;
      }
      if (d.t !== 'hello' || g.ok) return;
      if (S.guests.size >= S.max - 1) { c.send({ t: 'full' }); setTimeout(() => c.close(), 300); return; }
      g.ok = true;
      g.name = cleanName(d.name) || 'プレイヤー';
      g.id = S.nextId++;
      S.guests.set(c.peer, g);
      if (S.wk && typeof d.pub === 'string' && d.pub.length < 200) { // I1: ID のあるゲスト → 署名の問題を出す（答えが来るまでワールドは送らない）
        g.pub = d.pub; g.auth = 1;
        g.ch = b64(crypto.getRandomValues(new Uint8Array(16)));
        g.at = setTimeout(() => { if (my === S.token && g.auth !== 3) try { c.close(); } catch (e) {} }, 20000);
        c.send({ t: 'welcome', name: S.name, room: S.room, max: S.max, id: g.id, ch: g.ch, wk: S.wk });
      } else {
        c.send({ t: 'welcome', name: S.name, room: S.room, max: S.max, id: g.id });
        sendWorld(g, my); // ホストの今のワールドを送る（細切れ）
      }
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
      dropAvatar(gone.id);
      try { if (K.mobAdopt) K.mobAdopt(gone.id); } catch (e) {} // その人が動かしていたモブはホストが引き継ぐ
      for (const o of S.guests.values()) if (o !== gone && o.ready) try { o.conn.send({ t: 'mob', o: gone.id, a: [] }); } catch (e) {}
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
    S.others.clear(); S.myId = null; S.wk = ''; S.seq = 0; S.lastSv = ''; S.svT = 0;
    setState('loading');
    open('mps');
    await loadPid();
    if (my !== S.token) return;
    try { await loadPeerJS(); } catch (e) {
      if (my === S.token) fail('通信部品（PeerJS）を読み込めませんでした。ネットワークを確認してください');
      return;
    }
    if (my !== S.token) return;
    setState('connecting');

    const peer = new Peer();
    S.peer = peer;
    S.timer = setTimeout(() => { if (my === S.token && S.state === 'connecting') fail('時間内につながりませんでした（相手のネットワークによっては、つながらないことがあります）'); }, CONNECT_TIMEOUT);
    peer.on('error', (e) => {
      if (my !== S.token) return;
      if (S.conn && S.conn.open && NET_ERR.includes(e && e.type)) return; // つながった後は仲介サーバーが要らない（切れても、ホストとはそのまま遊べる）
      fail(errText(e));
    });
    peer.on('open', () => {
      if (my !== S.token) return;
      const c = peer.connect(PREFIX + opt.code, { reliable: true });
      S.conn = c;
      c.on('open', () => { if (my === S.token) c.send(PID ? { t: 'hello', name: S.name, pub: PID.pub } : { t: 'hello', name: S.name }); });
      c.on('data', (d) => {
        if (my !== S.token || !d) return;
        if (d.t === 'welcome') {
          clearTimeout(S.timer);
          S.hostName = cleanName(d.name) || 'ホスト';
          S.room = d.room || ''; S.max = d.max || 0; S.myId = d.id;
          S.ready = false; S.pct = 0;
          setState('receiving'); // このあと、ホストのワールドが届く
          addLog('つながりました', '#a0a0a0');
          S.wk = PID && typeof d.wk === 'string' && typeof d.ch === 'string' ? d.wk.slice(0, 200) : '';
          if (S.wk) signText('komoricraft-auth|' + opt.code + '|' + d.ch).then((sg) => { if (my === S.token) c.send({ t: 'auth', sg }); }).catch(() => { if (my === S.token) fail('プレイヤーIDの確認に失敗しました'); });
          else addLog(PID ? 'この部屋は持ち物の保存に対応していません（ホストが古い版です）' : 'この環境ではプレイヤーIDを使えないため、持ち物は保存されません', '#e0c080');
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
          const gr = data.gr; data.gr = 0; data.gp = 0;
          const go = () => { S.onStart = () => {
            if (my !== S.token) return;
            S.ready = true;
            N.guest = 1;
            remember({ code: S.code, room: S.room, host: S.hostName });
            for (const a of S.pend) applyBlocks(a); // 準備中に届いていた変更
            S.pend = [];
            setState('connected');
            try { S.conn.send({ t: 'ready' }); } catch (e) {}
            addLog('ワールドに入りました', '#a0a0a0');
            closeAll();
            K.toast('ワールドに入りました。' + (S.rmsg ? S.rmsg + '。' : '') + '「ゲームに戻る」を押すと始まります', 6000);
            S.rmsg = '';
            S.svT = performance.now(); // 入ってすぐの状態も預ける
            S.lastSv = '';
          };
          try { K.startShared(data, r.meta); } catch (e) { console.error(e); fail('ワールドを開けませんでした'); } };
          if (!S.wk) { go(); return; }
          restoreRec(gr, data).then((msg) => { if (my !== S.token) return; S.rmsg = msg ? msg[0] : ''; if (msg) addLog(msg[0], msg[1]); go(); }); // I1: 前回の持ち物を戻す
        } else if (d.t === 'blk') { // ホストから来たブロック変更
          if (!Array.isArray(d.a)) return;
          const a = d.a.slice(0, BLK_MAX);
          if (S.ready) applyBlocks(a); else S.pend.push(a);
        } else if (d.t === 'pos') {
          if (S.ready && d.id !== S.myId) setOther(d.id, cleanName(d.name) || '?', cleanPos(d));
        } else if (d.t === 'bye') {
          S.others.delete(d.id);
          dropAvatar(d.id);
        } else if (d.t === 'time') {
          if (S.ready) setTod(d.tod);
        } else if (S.ready && guestRecv(d)) {
        } else if (d.t === 'chat') {
          const text = cleanText(d.text);
          if (text) addChat(cleanName(d.name) || '?', text, false);
        } else if (d.t === 'full') {
          fail('その部屋は満員です');
        } else if (d.t === 'resync') {
          fail('読み込み中にワールドが大きく変わったため、つなぎ直しが必要です。もう一度入ってください');
        } else if (d.t === 'authfail') {
          fail('プレイヤーIDの確認に失敗しました');
        } else if (d.t === 'dupid') {
          fail('同じプレイヤーIDの人が、すでにこの部屋に入っています');
        }
      });
      c.on('close', () => {
        if (my !== S.token) return;
        // 片づけは、すでにエラーになっていても必ず行う（N.guest が残ると、落としたアイテムが消える・かまどが止まるなど）
        clearTimeout(S.timer);
        S.others.clear();
        clearAvatars();
        N.guest = 0;
        for (const o of (K.drops ? K.drops() : [])) o.nid = 0; // 切れた後は自分だけのアイテムとして扱う
        try { if (K.mobAdopt) K.mobAdopt(null); } catch (e) {} // ほかの人が動かしていたモブは、自分が引き継ぐ
        if (S.state === 'error') return; // 理由（満員など）はもう出ている
        setState('error', S.ready ? 'ホストとの接続が切れました（ワールドはそのまま遊べますが、共有はされません）' : '部屋との接続が切れました');
        K.toast('ホストとの接続が切れました');
      });
      c.on('error', () => { if (my === S.token) fail('接続に失敗しました'); });
    });
  };


  // ---------- I1: ゲストの持ち物の記録 ----------
  // ホストから届いた記録 gr と、この端末の記録を自分の鍵で確かめ、新しい方でワールドの中身（data）を書き換える。
  // 返す値: 画面に出す [文, 色]（何も無ければ null）
  const restoreRec = async (gr, data) => {
    const wk = S.wk;
    let h = null, l = null, bad = false;
    if (gr) { const o = await openRec(gr); if (o && o.w === wk) h = o; else bad = true; }
    const loc = gplAll()[wk];
    if (loc) { const o = await openRec(loc); if (o && o.w === wk) l = o; }
    let use = h, msg = null;
    if (l && (!h || l.n > h.n)) {
      use = l;
      msg = bad ? ['ホストに預けた持ち物の記録が書き換えられていたため使わず、この端末の記録から戻しました', '#f0a080']
        : h ? ['ホストに預けた持ち物の記録が古かったため、この端末の記録から戻しました', '#f0a080']
        : ['ホストに持ち物の記録が無かったため、この端末の記録から戻しました', '#e0c080'];
    } else if (h) msg = ['前回の持ち物を戻しました', '#a0e0a0'];
    else if (bad) msg = ['ホストに預けた持ち物の記録が書き換えられていたため、使いませんでした', '#f0a080'];
    S.seq = Math.max(h ? h.n : 0, l ? l.n : 0);
    if (!use) return msg;
    const num = (v) => typeof v === 'number' && Number.isFinite(v);
    if (Array.isArray(use.p) && use.p.length === 5 && use.p.every(num) && use.p[1] > -64 && use.p[1] < 400) data.p = use.p.slice();
    if (Array.isArray(use.h) && use.h.length === 9 && use.h.every((v) => Number.isInteger(v))) data.h = use.h.slice();
    if (Number.isInteger(use.l) && use.l >= 0 && use.l < 9) data.l = use.l;
    data.f = use.f ? 1 : 0;
    data.sv = use.sv && typeof use.sv === 'object' ? use.sv : 0;
    return msg;
  };
  // 今の持ち物などに署名して、この端末とホストに預ける（force: 変わっていなくても）
  const guestSave = async (c, force) => {
    if (!PID || !S.wk || !K.myState || (S.saving && !force)) return;
    let st;
    try { st = K.myState(); } catch (e) { return; }
    const sig = JSON.stringify(st);
    if (!force && sig === S.lastSv) return;
    S.saving = true;
    try {
      const wk = S.wk, n = ++S.seq;
      const pl = JSON.stringify({ v: 1, id: PID.fp, w: wk, n, t: Date.now(), ...st });
      const sg = await signText(pl);
      gplSet(wk, { pl, sg });
      S.lastSv = sig;
      try { c.send({ t: 'gsave', pl, sg }); } catch (e) {}
    } catch (e) { console.error(e); } finally { S.saving = false; }
  };
  // 遊んでいる間: 3 秒ごとに見て、変わっていれば預ける（変わらなくても 60 秒ごとに 1 回）
  setInterval(() => {
    if (S.role !== 'guest' || !S.ready || S.state !== 'connected' || !S.conn || !S.wk) return;
    const now = performance.now(), force = now - S.svT > 60000;
    if (force) S.svT = now;
    guestSave(S.conn, force);
  }, 3000);
  // タブを閉じた時は署名が間に合わないので、最後に預けた記録（数秒前）が残る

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
    feed(name + ': ' + text, mine ? '#9fd' : '#fff'); // 画面を閉じていても気づける（左下に出る）
  };

  // チャットは一人の時でも使える（だれともつながっていない時は、自分の画面に出るだけ）
  const online = () => (S.role === 'host' && S.guests.size > 0) || (S.role === 'guest' && S.state === 'connected');
  const canChat = () => true;
  const sendChat = (raw) => {
    const text = cleanText(raw);
    if (!text) return false;
    const name = S.name || myName();
    if (online()) {
      const msg = { t: 'chat', name, text };
      try {
        if (S.role === 'host') { for (const g of S.guests.values()) g.conn.send(msg); }
        else S.conn.send(msg);
      } catch (e) { K.toast('送れませんでした'); return false; }
    }
    addChat(name, text, true);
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
      btn('戻る', () => { if (chatFromGame) { chatFromGame = false; closeAll(); } else open('mps'); }),
    );
    // Enter で送信。空のまま Enter なら入力を終える（矢印キーのポインターが動かせる）
    $('mpti').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      if ($('mpti').value.trim()) send(); else $('mpti').blur();
      if (chatFromGame) { chatFromGame = false; closeAll(); if (K.resume && K.inGame && K.inGame()) K.resume(); } // ゲーム中に開いた時は、送ったらゲームに戻る
    });
  };


  // ---------- C1: 位置・向き・持ち物の送受信（数値で確認）----------
  const SEND_HZ = 15;                 // 1 秒に送る回数（10〜20）
  const SEND_EVERY = 1 / SEND_HZ;
  const r2 = (v) => Math.round(v * 100) / 100;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const num = (v) => (typeof v === 'number' && isFinite(v) ? Math.max(-1e6, Math.min(1e6, v)) : 0);
  const cleanPos = (d) => ({ x: num(d.x), y: num(d.y), z: num(d.z), yaw: num(d.yaw), pitch: num(d.pitch), hold: num(d.hold) | 0, pl: d.pl ? 1 : 0, sw: d.sw ? 1 : 0, dd: d.dd ? 1 : 0, hu: d.hu ? 1 : 0, ck: typeof d.ck === 'string' && /^-?\d+,\d+,-?\d+$/.test(d.ck) ? d.ck : '' });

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
    hold: (K.hold | 0) || 0, pl: K.play ? 1 : 0, sw: K.swing ? 1 : 0, dd: K.dead ? 1 : 0, hu: K.hurt ? 1 : 0, ck: K.openChest || '',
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
      d.mb = 0;                                           // モブはセーブデータからではなく、動いている様子として届く
      d.sv = 0;                                           // ホストの持ち物・体力などはゲストに渡さない（サバイバルは手ぶらで始まる）
      d.gp = 0;                                           // ほかのゲストの記録は渡さない
      d.gr = g.fp && K.gpGet ? K.gpGet(g.fp) || 0 : 0;    // I1: このゲストの、署名つきの持ち物の記録（ゲストが自分で確かめる）
      const json = JSON.stringify(d);
      const SIZE = 16000, n = Math.ceil(json.length / SIZE);
      g.conn.send({ t: 'wh', n, size: json.length, meta: { name: meta.name, gv: meta.gv, mode: meta.mode } });
      for (let i = 0; i < n; i++) {
        if (my !== S.token || g.conn.open === false) return;
        while (g.conn.dataChannel && g.conn.dataChannel.bufferedAmount > 1e6) { // 送りすぎない
          if (my !== S.token || g.conn.open === false) return; // 待っている間に切れた（閉じても bufferedAmount は 0 に戻らない）
          await sleep(20);
        }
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
  const PEND_MAX = 400000; // 読み込み中のゲストに溜めておく数値の上限（4 つで 1 ブロック → 10 万ブロック）
  const toGuests = (a, except) => {
    for (const o of S.guests.values()) {
      if (o === except || !o.ok) continue;
      if (o.ready) { try { o.conn.send({ t: 'blk', a }); } catch (e) {} continue; }
      if (o.over) continue;
      o.pendN = (o.pendN || 0) + a.length;
      if (o.pendN > PEND_MAX) { // 多すぎて溜められない → 食い違ったまま遊ばせず、入り直してもらう
        o.over = true; o.pend = [];
        try { o.conn.send({ t: 'resync' }); } catch (e) {}
        setTimeout(() => { try { o.conn.close(); } catch (e) {} }, 300);
        continue;
      }
      // 小さな変更は 1 つにまとめる（1 回のメッセージは BLK_MAX まで。ゲストはそれより先を読まない）
      const last = o.pend[o.pend.length - 1];
      if (last && last.length + a.length <= BLK_MAX) { for (const v of a) last.push(v); } else o.pend.push(a.slice());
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
      ov.style.cssText = 'position:fixed;left:calc(var(--u)*2);top:calc(var(--u)*13 + env(safe-area-inset-top,0px));z-index:5;margin:0;pointer-events:none;' +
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
    feedTick();
    avatarsTick(dt);
    N.hosting = S.role === 'host' && S.guests.size > 0 ? 1 : 0;
    if (!syncActive()) { accSend = 0; lastTod = null; return; }
    timeTick(dt);
    const now = performance.now();
    if (now - S.sendT0 >= 1000) { S.sendHz = Math.round(S.sendCnt * 1000 / (now - S.sendT0)); S.sendCnt = 0; S.sendT0 = now; }
    flushBlocks();
    shareTick(dt); // ブロックの変更を送ってから、チェストなどの中身を送る（置いた直後の中身が、置く前に届かないように）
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
        btn('チャット', () => { renderLog(); open('mpt'); }),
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
    if (S.role === 'guest' && S.state !== 'error') { names.push(S.hostName + '（ホスト）', S.name + '（あなた）'); for (const [id, o] of S.others) if (id !== 0) names.push(o.name); }
    for (const nm of names) pl.append(el('div', {}, nm));
  };

  // =====================================================================
  // E1: 相手の姿（3D）
  // =====================================================================
  const AV = new Map(); // id -> {root, parts, mats, held, hid, tag, x,y,z,yaw,pitch, wp, sw, ltT}
  const SHIRT = [['#2f6f8f', '#2a6584', '#33789a'], ['#8f2f3c', '#84283a', '#9a3346'], ['#2f8f4a', '#287f42', '#339a52'],
    ['#7a4f9a', '#6e4590', '#8658a6'], ['#9a7a2f', '#8f6f28', '#a68533'], ['#2f8f88', '#287f79', '#339a93'], ['#5a5a66', '#50505c', '#64646f']];

  const nameTag = (THREE, text) => {
    const c = document.createElement('canvas'), x = c.getContext('2d'), F = '28px DotGothic16, monospace';
    x.font = F;
    const w = Math.ceil(x.measureText(text).width) + 20;
    c.width = w; c.height = 40;
    x.font = F; x.fillStyle = 'rgba(0,0,0,.45)'; x.fillRect(0, 0, w, 40);
    x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillText(text, w / 2, 21);
    const t = new THREE.CanvasTexture(c);
    t.minFilter = THREE.LinearFilter;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, depthWrite: false, transparent: true }));
    sp.scale.set(w / 40 * 0.3, 0.3, 1);
    sp.renderOrder = 10;
    return sp;
  };

  const makeAvatar = (id, name) => {
    const THREE = K.THREE, sc = K.scene;
    if (!THREE || !sc || !K.kit) return null;
    const kit = K.kit(), U = 1.8 / 32, mats = [];
    const mat = (cols, s) => { const m = new THREE.MeshBasicMaterial({ map: kit.pixTex(cols, s), vertexColors: true }); mats.push(m); return m; };
    const root = new THREE.Group();
    const box = (par, m, w, h, d, x, y, z) => { const M = new THREE.Mesh(kit.shadeBox(new THREE.BoxGeometry(w, h, d)), m); M.position.set(x, y, z); par.add(M); return M; };
    const piv = (x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); root.add(g); return g; };
    const jac = mat(SHIRT[id % SHIRT.length], 3 + id), cuf = mat(['#e8a33c', '#de9530'], 5), skin = mat(['#d9a27c', '#d39a73', '#cf956f', '#dcaa86'], 7),
      pan = mat(['#3c3f46', '#363940', '#42454d'], 9), sho = mat(['#5a3a24', '#4e3220'], 11), zip = mat(['#e8a33c'], 1);
    const P = {};
    for (const s of [-1, 1]) { const L = piv(s * 2 * U, 12 * U, 0); box(L, pan, 4 * U, 9 * U, 4 * U, 0, -4.5 * U, 0); box(L, sho, 4.1 * U, 3 * U, 4.1 * U, 0, -10.5 * U, 0); P[s > 0 ? 'lr' : 'll'] = L; }
    box(root, jac, 8 * U, 12 * U, 4 * U, 0, 18 * U, 0); box(root, zip, 1 * U, 11 * U, .2 * U, 0, 18.5 * U, -2.05 * U);
    for (const s of [-1, 1]) { const A = piv(s * 6 * U, 22 * U, 0); box(A, jac, 4 * U, 7 * U, 4 * U, 0, -1.5 * U, 0); box(A, cuf, 4.05 * U, 1 * U, 4.05 * U, 0, -5.5 * U, 0); box(A, skin, 4 * U, 4 * U, 4 * U, 0, -8 * U, 0); P[s > 0 ? 'ar' : 'al'] = A; }
    const H = piv(0, 24 * U, 0), hm = [0, 1, 2, 3, 4, 5].map((f) => { const m = new THREE.MeshBasicMaterial({ map: kit.headTex(f), vertexColors: true }); mats.push(m); return m; });
    const HM = new THREE.Mesh(kit.shadeBox(new THREE.BoxGeometry(8 * U, 8 * U, 8 * U)), hm); HM.position.y = 4 * U; H.add(HM); P.h = H;
    const held = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ map: kit.atlas, vertexColors: true, alphaTest: .5 }));
    held.visible = false; P.ar.add(held);
    const tag = nameTag(THREE, name); tag.position.y = 2.15; root.add(tag);
    root.visible = false;
    sc.add(root);
    return { root, P, mats, held, hid: -1, tag, name, x: null, y: 0, z: 0, yaw: 0, pitch: 0, wp: 0, amp: 0, swT: 1, lt: 1, bl: 0, ltT: 0, kit };
  };

  const disposeAvatar = (a) => {
    try {
      K.scene && K.scene.remove(a.root);
      a.root.traverse((o) => { if (o.geometry && o !== a.held) o.geometry.dispose(); });
      a.mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
      a.tag.material.map.dispose(); a.tag.material.dispose();
    } catch (e) {}
  };
  const dropAvatar = (id) => { const a = AV.get(id); if (a) { disposeAvatar(a); AV.delete(id); } };
  const clearAvatars = () => { for (const id of [...AV.keys()]) dropAvatar(id); };

  const angLerp = (a, b, k) => { let d = b - a; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; return a + d * k; };

  const avatarsTick = (dt) => {
    for (const id of [...AV.keys()]) if (!S.others.has(id)) dropAvatar(id);
    if (!S.others.size) return;
    const show = !!(K.inGame && K.inGame()) && syncActive();
    for (const [id, o] of S.others) {
      let a = AV.get(id);
      if (!a) { a = makeAvatar(id, o.name); if (!a) return; AV.set(id, a); }
      if (a.name !== o.name) { a.root.remove(a.tag); a.tag.material.map.dispose(); a.tag.material.dispose(); a.tag = nameTag(K.THREE, o.name); a.tag.position.y = 2.15; a.root.add(a.tag); a.name = o.name; }
      a.root.visible = show && !o.dd && performance.now() - o.t < 10000; // 10 秒以上なにも届かない人・死んでいる人は隠す
      if (!a.root.visible) continue;
      // 届いた位置へなめらかに（遠く離れたらその場へ移す）
      const k = 1 - Math.exp(-dt * 14);
      if (a.x === null || Math.hypot(o.x - a.x, o.y - a.y, o.z - a.z) > 8) { a.x = o.x; a.y = o.y; a.z = o.z; a.yaw = o.yaw; a.pitch = o.pitch; }
      const px = a.x, pz = a.z;
      a.x += (o.x - a.x) * k; a.y += (o.y - a.y) * k; a.z += (o.z - a.z) * k;
      a.yaw = angLerp(a.yaw, o.yaw, k); a.pitch += (o.pitch - a.pitch) * k;
      const sp = dt > 0 ? Math.hypot(a.x - px, a.z - pz) / dt : 0;
      a.amp += ((sp > .3 ? Math.min(1, sp / 4.3) : 0) - a.amp) * Math.min(1, dt * 8);
      a.wp += sp * dt * 1.9;
      if (o.sw && a.swT >= .6) a.swT = 0;
      a.swT = Math.min(1, a.swT + dt / .28);
      const w = Math.sin(a.wp) * a.amp * .7, sw = Math.sin(Math.PI * Math.sqrt(a.swT));
      a.root.position.set(a.x, a.y, a.z); a.root.rotation.y = a.yaw;
      a.P.ll.rotation.x = w; a.P.lr.rotation.x = -w; a.P.al.rotation.x = -w; a.P.ar.rotation.x = w + 1.3 * sw; a.P.ar.rotation.z = -.15 * sw;
      a.P.h.rotation.x = a.pitch;
      if (o.hold !== a.hid) { a.hid = o.hold; try { a.kit.setHeld(a.held, o.hold, 0); } catch (e) { a.held.visible = false; } }
      if ((a.ltT -= dt) <= 0) { a.ltT = .25; const l = a.kit.light(a.x, a.y + 1.6, a.z); a.lt = l[0]; a.bl = l[1]; }
      a.hurtT = Math.max(0, (a.hurtT || 0) - dt);
      const red = o.hu || a.hurtT > 0 ? .4 : 1; // ダメージを受けた時は赤く光る
      for (const m of a.mats) a.kit.litRGB(m, a.lt, a.bl, red);
      if (a.held.visible) a.kit.litRGB(a.held.material, a.lt, a.bl);
    }
  };


  // =====================================================================
  // E1: 時刻の同期
  // =====================================================================
  let lastTod = null, accTime = 0;
  const setTod = (t) => { if (typeof t !== 'number' || !isFinite(t) || !K.setTod) return; K.setTod(t); lastTod = K.tod; };
  const sendTime = () => {
    const msg = { t: 'time', tod: K.tod };
    try {
      if (S.role === 'host') { for (const g of S.guests.values()) if (g.ready) g.conn.send(msg); }
      else if (S.conn) S.conn.send(msg);
    } catch (e) {}
  };
  const timeTick = (dt) => {
    const t = K.tod;
    if (lastTod !== null) {
      let d = t - lastTod; d -= Math.round(d);
      if (Math.abs(d) > 0.01) sendTime(); // 時刻が飛んだ（ベッドで寝て朝になった）→ みんなに知らせる
    }
    lastTod = t;
    if (S.role === 'host' && (accTime += dt) >= 5) { accTime = 0; sendTime(); } // ホストは 5 秒ごとに配る
  };


  // =====================================================================
  // E1: 前に入った部屋（「部屋に入る」の一覧）
  // =====================================================================
  const KEY_ROOMS = 'komoricraft-mprooms';
  const rooms = () => { try { const a = JSON.parse(localStorage.getItem(KEY_ROOMS)); return Array.isArray(a) ? a.filter((r) => r && typeof r.code === 'string') : []; } catch (e) { return []; } };
  const remember = (r) => {
    if (!r.code) return;
    const a = rooms().filter((x) => x.code !== r.code);
    a.unshift({ code: r.code, room: cleanText(r.room || '').slice(0, 24), host: cleanName(r.host || ''), t: Date.now() });
    try { localStorage.setItem(KEY_ROOMS, JSON.stringify(a.slice(0, 8))); } catch (e) {}
  };
  N.ui.list = rooms;
  N.ui.join = (r) => startGuest({ name: myName(), code: r.code });


  // =====================================================================
  // E1: ゲーム中のチャット（T キー）と、左下に出る発言
  // =====================================================================
  let feedEl = null, chatFromGame = false;
  const FEED = [];
  const feed = (text, color) => {
    if (K.chatAdd) { K.chatAdd(text, color); return; } // 本体にチャット欄がある時は、そこに出す
    FEED.push({ text, color, t: performance.now() });
    if (FEED.length > 6) FEED.shift();
    feedTick(true);
  };
  const feedTick = (force) => {
    if (K.chatAdd) return;
    if (!feedEl) {
      feedEl = el('div', { id: 'mpf' });
      feedEl.style.cssText = 'position:fixed;left:calc(var(--u)*2);bottom:calc(var(--u)*46 + env(safe-area-inset-bottom,0px));z-index:5;pointer-events:none;' +
        'display:flex;flex-direction:column;gap:calc(var(--u)*1);max-width:min(calc(var(--u)*200),70vw);font-size:calc(var(--u)*7);text-shadow:var(--u) var(--u) 0 #3f3f3f';
      document.body.append(feedEl);
    }
    const now = performance.now();
    while (FEED.length && now - FEED[0].t > 10000) { FEED.shift(); force = true; } // 10 秒で消える
    if (!force) return;
    feedEl.replaceChildren(...FEED.map((f) => {
      const d = el('div', {}, f.text);
      d.style.cssText = 'background:rgba(0,0,0,.45);padding:0 calc(var(--u)*2);word-break:break-all;color:' + f.color;
      return d;
    }));
  };
  const openGameChat = () => {
    if (!canChat()) return;
    if (K.pause) K.pause();
    chatFromGame = true;
    renderLog();
    open('mpt');
    $('mpti').focus();
  };
  addEventListener('keydown', (e) => {
    if (K.chatOpen || e.code !== 'KeyT' || e.repeat || !K.play || !canChat()) return; // 本体にチャットがある時は、本体の T キーを使う
    e.preventDefault();
    openGameChat();
  });

  // =====================================================================
  // F1: モブ・落ちているアイテム・かまど・プレイヤーどうしの攻撃
  // =====================================================================
  const readyGuests = () => [...S.guests.values()].filter((g) => g.ok && g.ready);
  const toReady = (msg, except) => { for (const g of readyGuests()) if (g !== except) try { g.conn.send(msg); } catch (e) {} };
  const toHost = (msg) => { try { if (S.conn) S.conn.send(msg); } catch (e) {} };
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, isNum(v) ? v : 0));
  const okItem = (id, n, d) => Number.isInteger(id) && id > 0 && id < 1000 && Number.isInteger(n) && n > 0 && n <= 64 && Number.isInteger(d) && d >= 0 && d < 5000;
  const okEnch = (e) => Array.isArray(e) && e.length > 0 && e.length <= 10 && e.every((q) => Array.isArray(q) && Number.isInteger(q[0]) && (q[0] === -2 ? typeof q[1] === 'string' && q[1].length <= 35 : q[0] === -1 ? Number.isInteger(q[1]) && q[1] > 0 && q[1] <= 10000 : q[0] >= 0 && q[0] < 100 && Number.isInteger(q[1]) && q[1] >= 1 && q[1] <= 10)); // エンチャント・前の作業のコスト(-1)・名前(-2)
  const ench = (e) => (okEnch(e) ? e.map((q) => [q[0], q[1]]) : undefined);
  const okDrop = (a) => Array.isArray(a) && a.length >= 9 && okItem(a[0], a[1], a[2]) && a.slice(3, 10).every(isNum) && Math.abs(a[3]) < 1e6 && Math.abs(a[5]) < 1e6;

  // ---- ほかのプレイヤー（本体が使う: 攻撃の当たり判定・ゾンビの追いかける相手）----
  // raw=1: 届いた最新の位置（ゾンビ用）、なし: 画面に見えている位置（攻撃の当たり判定用）
  N.players = (raw) => {
    if (!syncActive()) return [];
    const now = performance.now(), L = [];
    for (const [id, o] of S.others) {
      if (o.dd || now - o.t > 5000) continue;
      const a = AV.get(id);
      if (!raw && a && a.x !== null && a.root.visible) L.push({ id, x: a.x, y: a.y, z: a.z });
      else L.push({ id, x: o.x, y: o.y, z: o.z });
    }
    return L;
  };

  // ---- 攻撃（プレイヤー・ゾンビのパンチ）----
  N.hitPlayer = (id, dmg, kx, kz, cause) => {
    if (!syncActive()) return;
    const msg = { t: 'hit', to: id, dmg: clamp(dmg, 0, 20), kx: clamp(kx, -10, 10), kz: clamp(kz, -10, 10), c: cause === 'zombie' ? 'zombie' : 'p:' + S.name };
    if (msg.c !== 'zombie') { const a = AV.get(id); if (a) a.hurtT = .35; } // 当てた側でも赤く光らせる
    if (S.role === 'host') { const g = readyGuests().find((x) => x.id === id); if (g) try { g.conn.send(msg); } catch (e) {} }
    else toHost(msg);
  };
  const takeHit = (d) => { if (K.hurtMe) K.hurtMe(clamp(d.dmg, 0, 20), d.c, clamp(d.kx, -10, 10), clamp(d.kz, -10, 10)); };

  // ---- モブ ----
  const MOB_ID = 1000000; // 番号 = 動かしている人の番号 × MOB_ID + その人の中の番号
  const myOwner = () => (S.role === 'host' ? 0 : S.myId | 0);
  const ownerOf = (gid) => Math.floor(gid / MOB_ID);
  const matkMsg = (n, dmg, kx, kz, f) => ({ t: 'matk', n, dmg: clamp(dmg, 0, 20), kx: clamp(kx, -8, 8), kz: clamp(kz, -8, 8), f: Number.isInteger(f) ? f & 15 : 0 }); // f: 火属性・ドロップ増加のエンチャント
  const matkLocal = (d) => { if (K.mobHit) K.mobHit(d.n - myOwner() * MOB_ID, d.dmg, d.kx, d.kz, d.f); };
  N.mobHit = (gid, dmg, kx, kz, f) => {
    if (!Number.isInteger(gid)) return;
    const m = matkMsg(gid, dmg, kx, kz, f), ow = ownerOf(gid);
    if (S.role === 'host') { const g = readyGuests().find((x) => x.id === ow); if (g) try { g.conn.send(m); } catch (e) {} }
    else toHost(m);
  };
  // ---- 村人との取引: その村人を動かしている人が取引を決めて、取引の一覧を返す（i: 使った取引の番号、-1 は一覧だけ）----
  const okOffers = (a) => Array.isArray(a) && a.length <= 40 && JSON.stringify(a).length < 8000;
  const vilAnswer = (n, i) => (K.vilReq ? K.vilReq(n - myOwner() * MOB_ID, i) : null); // 自分の村人
  N.vilReq = (gid, i) => {
    if (!syncActive() || !Number.isInteger(gid) || !Number.isInteger(i) || i < -1 || i >= 40) return;
    const m = { t: 'vreq', n: gid, i }, ow = ownerOf(gid);
    if (S.role === 'host') { const g = readyGuests().find((x) => x.id === ow); if (g) try { g.conn.send({ ...m, w: 0 }); } catch (e) {} }
    else toHost(m);
  };
  let lastMob = '', accMob = 0, mobForce = 0;
  // ゲストから届いたモブの様子を確かめる（その人の番号の範囲のものだけ）
  const okMobs = (a, ow) => (Array.isArray(a) ? a.slice(0, 300).filter((m) => Array.isArray(m) && Number.isInteger(m[0]) && ownerOf(m[0]) === ow) : []);

  // ---- 落ちているアイテム ----
  let dropN = 0;
  const nextDrop = () => { for (const o of K.drops()) if (o.nid > dropN) dropN = o.nid; return ++dropN; };
  N.dropHook = (id, n, d, x, y, z, vx, vy, vz, dl, e) => {
    const a = [id, n, d | 0, x, y, z, vx, vy, vz, dl];
    if (okEnch(e)) a.push(e); // エンチャント
    if (N.guest && S.conn) { toHost({ t: 'dreq', a }); return true; }       // ゲスト: ホストに落としてもらう
    if (N.hosting) { const nid = nextDrop(); toReady({ t: 'dadd', nid, a }); return nid; } // ホスト: 番号を付けて配る
    return 0;
  };
  N.dropGone = (nid) => { if (N.hosting) toReady({ t: 'ddel', nid }); };
  N.dropCount = (nid, n) => { if (N.hosting) toReady({ t: 'dn', nid, n }); };
  N.pickHook = (nid) => toHost({ t: 'dpick', nid });

  // ---- かまど ----
  const sentF = new Map(), fEdit = new Map(); // sentF: ホストが最後に配った中身、fEdit: ゲストが自分で変えた時刻（すぐ後に届く古い中身で戻らないように）
  let accF = 0;
  // ---- チェスト ----
  const CKEY = /^-?\d+,\d+,-?\d+$/;
  const okChest = (a) => Array.isArray(a) && a.length <= 27 && a.every((x) => x === 0 || x === null || (Array.isArray(x) && okItem(x[0], x[1], x[2] | 0)));
  let cPend = [], cSeq = 0, accC = 0; // cPend: ゲストがホストの返事を待っている操作 [{id, keys, pre}]
  N.openChests = () => { // ほかの人が開いているチェスト（ふたを開けるため）
    if (!syncActive()) return [];
    const now = performance.now(), L = [];
    for (const o of S.others.values()) if (o.ck && !o.dd && now - o.t < 5000) L.push(o.ck);
    return L;
  };
  N.chestOpen = (keys) => { if (N.guest && Array.isArray(keys)) toHost({ t: 'cget', k: keys.slice(0, 2) }); }; // ゲスト: 開けたら最新の中身をもらう
  N.chestEdit = (keys, pre) => { // ゲスト: 中身を変えたらホストへ（変える前のようすも付けて）
    if (!N.guest || !pre || !K.chestGet) return;
    const a = {}, b = {};
    for (const k of keys.slice(0, 2)) { a[k] = K.chestGet(k); b[k] = pre.b[k]; }
    const id = ++cSeq;
    cPend.push({ id, keys: keys.slice(0, 2), pre });
    if (cPend.length > 50) cPend.shift();
    toHost({ t: 'cedit', id, b, a });
  };
  const pending = (k) => cPend.some((p) => p.keys.includes(k));
  N.furnOpen = (k) => { if (N.guest) toHost({ t: 'fget', k }); };
  N.furnEdit = (k) => { if (!N.guest) return; fEdit.set(k, performance.now()); toHost({ t: 'furn', k, F: K.furnGet(k) }); };
  const okSlot = (a) => a === 0 || a === null || (Array.isArray(a) && okItem(a[0], a[1], a[2] | 0));
  const okFurn = (k, F) => typeof k === 'string' && /^-?\d+,\d+,-?\d+$/.test(k) && F && okSlot(F.i) && okSlot(F.f) && okSlot(F.o);

  // ホスト: 入ったばかりのゲストに、今の様子をまとめて送る
  const sendAllTo = (g) => {
    try {
      const L = [];
      for (const o of K.drops()) { if (!o.nid) o.nid = nextDrop(); L.push([o.nid, [o.id, o.n, o.d, o.x, o.y, o.z, 0, 0, 0, 0].concat(okEnch(o.e) ? [o.e] : [])]); }
      g.conn.send({ t: 'dall', a: L });
      for (const k of K.furnKeys()) g.conn.send({ t: 'furn', k, F: K.furnGet(k) });
      if (K.chestKeys) for (const k of K.chestKeys()) g.conn.send({ t: 'chest', k, s: K.chestGet(k) });
      g.conn.send({ t: 'mob', o: 0, a: mySnap() });
      for (const o of readyGuests()) if (o !== g && o.mobs) g.conn.send({ t: 'mob', o: o.id, a: o.mobs });
    } catch (e) { console.error(e); }
  };

  // ホスト: ゲストから届いたもの（扱ったら true）
  const hostRecv = (g, d) => {
    switch (d.t) {
      case 'hit': // ゲストの攻撃（またはゲストが動かしているゾンビのパンチ）→ 自分あて、またはほかのゲストへ中継（攻撃した人の名前はホストが付ける）
        if (!isNum(d.to)) return true;
        { const m = { t: 'hit', to: d.to, dmg: d.dmg, kx: d.kx, kz: d.kz, c: d.c === 'zombie' ? 'zombie' : 'p:' + g.name };
          if (d.to === 0) takeHit(m); else { const o = readyGuests().find((x) => x.id === d.to); if (o && o !== g) try { o.conn.send(m); } catch (e) {} } }
        return true;
      case 'matk': { // モブへの攻撃 → そのモブを動かしている人へ
        if (!Number.isInteger(d.n)) return true;
        const m = matkMsg(d.n, d.dmg, d.kx, d.kz, d.f), ow = ownerOf(d.n);
        if (ow === 0) matkLocal(m);
        else { const o = readyGuests().find((x) => x.id === ow); if (o && o !== g) try { o.conn.send(m); } catch (e) {} }
        return true;
      }
      case 'mob': { // ゲストが動かしているモブ → 自分の画面に映し、ほかのゲストへ配る
        const a = okMobs(d.a, g.id);
        g.mobs = a;
        if (K.mobApply) K.mobApply(g.id, a);
        toReady({ t: 'mob', o: g.id, a }, g);
        return true;
      }
      case 'vreq': { // ゲストが村人と取引 → 自分の村人なら答える、ほかのゲストの村人ならその人へ
        if (!Number.isInteger(d.n) || !Number.isInteger(d.i) || d.i < -1 || d.i >= 40) return true;
        const ow = ownerOf(d.n);
        if (ow === 0) { const a = vilAnswer(d.n, d.i); if (okOffers(a)) try { g.conn.send({ t: 'vres', n: d.n, a }); } catch (e) {} }
        else { const o = readyGuests().find((x) => x.id === ow); if (o && o !== g) try { o.conn.send({ t: 'vreq', n: d.n, i: d.i, w: g.id }); } catch (e) {} }
        return true;
      }
      case 'vres': { // ゲストの村人の答え → 頼んだ人（自分か、ほかのゲスト）へ
        if (!Number.isInteger(d.n) || ownerOf(d.n) !== g.id || !okOffers(d.a)) return true;
        if (d.w === 0) { if (K.vilOffers) K.vilOffers(d.n, d.a); }
        else { const o = readyGuests().find((x) => x.id === d.w); if (o && o !== g) try { o.conn.send({ t: 'vres', n: d.n, a: d.a }); } catch (e) {} }
        return true;
      }
      case 'dreq':
        if (okDrop(d.a)) K.dropNew(d.a.slice(0, 10).concat([ench(d.a[10])])); // 自分の世界に落とす → dropHook で番号を付けて全員へ
        return true;
      case 'dpick': {
        const r = K.dropTake(d.nid); // 消して（全員へ ddel）、拾った人に渡す
        if (r) try { g.conn.send({ t: 'dgive', a: r }); } catch (e) {}
        return true;
      }
      case 'fget': {
        const F = typeof d.k === 'string' ? K.furnGet(d.k) : null;
        if (F) try { g.conn.send({ t: 'furn', k: d.k, F }); } catch (e) {}
        return true;
      }
      case 'furn':
        if (okFurn(d.k, d.F)) { K.furnSet(d.k, d.F); }
        return true;
      case 'cget': // ゲストがチェストを開けた → 今の中身を渡す
        if (Array.isArray(d.k)) for (const k of d.k.slice(0, 2)) if (typeof k === 'string' && CKEY.test(k)) try { g.conn.send({ t: 'chest', k, s: K.chestGet(k) }); } catch (e) {}
        return true;
      case 'cedit': { // ゲストがチェストの中身を変えた → 「変える前」が自分の中身と同じなら受け入れる。違えば断る（同時に触った）
        if (!d.a || typeof d.a !== 'object' || !d.b || typeof d.b !== 'object') return true;
        const ks = Object.keys(d.a).slice(0, 2);
        const ok = ks.length && ks.every((k) => CKEY.test(k) && okChest(d.a[k]) && K.chestOk(k) && JSON.stringify(K.chestGet(k)) === d.b[k]);
        if (ok) { for (const k of ks) K.chestSet(k, d.a[k]); try { g.conn.send({ t: 'cack', id: d.id }); } catch (e) {} }
        else { const cur = {}; for (const k of ks) if (CKEY.test(k)) cur[k] = K.chestGet(k); try { g.conn.send({ t: 'crej', id: d.id, s: cur }); } catch (e) {} }
        return true;
      }
    }
    return false;
  };

  // ゲスト: ホストから届いたもの（扱ったら true）
  const guestRecv = (d) => {
    switch (d.t) {
      case 'hit': if (d.to === S.myId) takeHit(d); return true;
      case 'mob': { const o = Number.isInteger(d.o) ? d.o : 0; if (o !== S.myId && K.mobApply) K.mobApply(o, okMobs(d.a, o)); return true; }
      case 'matk': if (Number.isInteger(d.n) && ownerOf(d.n) === S.myId) matkLocal(matkMsg(d.n, d.dmg, d.kx, d.kz, d.f)); return true;
      case 'vreq': // 自分の村人との取引を頼まれた（ホスト経由）→ 答えをホストへ
        if (Number.isInteger(d.n) && ownerOf(d.n) === S.myId && Number.isInteger(d.i) && d.i >= -1 && d.i < 40 && Number.isInteger(d.w)) { const a = vilAnswer(d.n, d.i); if (okOffers(a)) toHost({ t: 'vres', n: d.n, a, w: d.w }); }
        return true;
      case 'vres': if (Number.isInteger(d.n) && okOffers(d.a) && K.vilOffers) K.vilOffers(d.n, d.a); return true;
      case 'dadd': if (Number.isInteger(d.nid) && okDrop(d.a)) K.dropAdd(d.nid, d.a.slice(0, 10).concat([ench(d.a[10])])); return true;
      case 'dall':
        if (Array.isArray(d.a)) for (const [nid, a] of d.a) if (Number.isInteger(nid) && okDrop(a)) { K.dropDel(nid); K.dropAdd(nid, a.slice(0, 10).concat([ench(a[10])])); }
        return true;
      case 'ddel': K.dropDel(d.nid); return true;
      case 'dn': if (Number.isInteger(d.n) && d.n > 0 && d.n <= 64) K.dropN(d.nid, d.n); return true;
      case 'dgive': if (Array.isArray(d.a) && okItem(d.a[0], d.a[1], d.a[2] | 0)) K.give(d.a[0], d.a[1], d.a[2] | 0, ench(d.a[3])); return true;
      case 'furn':
        if (okFurn(d.k, d.F) && !(fEdit.has(d.k) && performance.now() - fEdit.get(d.k) < 1000)) K.furnSet(d.k, d.F);
        return true;
      case 'fdel': if (typeof d.k === 'string') K.furnDel(d.k); return true;
      case 'chest': // ホストが配ったチェストの中身（自分の操作の返事を待っている間は、そのチェストは自分の方を使う）
        if (typeof d.k === 'string' && CKEY.test(d.k) && okChest(d.s) && !pending(d.k)) K.chestSet(d.k, d.s);
        return true;
      case 'cack': cPend = cPend.filter((p) => p.id > d.id); return true;
      case 'crej': { // 断られた → その操作の前に戻す（それより後の操作も取り消し）
        const i = cPend.findIndex((p) => p.id === d.id);
        if (i < 0) return true;
        const p = cPend[i];
        cPend = [];
        if (K.chestRestore) K.chestRestore(p.pre);
        if (d.s && typeof d.s === 'object') for (const k of Object.keys(d.s).slice(0, 2)) if (CKEY.test(k) && okChest(d.s[k])) K.chestSet(k, d.s[k]);
        K.toast('ほかの人が同時にさわったので、やり直してください');
        return true;
      }
    }
    return false;
  };

  // 自分が動かしているモブ（番号は全員で重ならない番号に直す）
  const mySnap = () => { const b = myOwner() * MOB_ID; return K.mobSnap().map((m) => { m[0] = b + m[0]; return m; }); };
  // モブの様子（1 秒に 10 回。変わっていなくても 1 秒に 1 回は送る）を、ゲストはホストへ・ホストはゲストたちへ。かまど（1 秒に 4 回）はホストだけ
  const shareTick = (dt) => {
    if (!K.mobSnap) return;
    mobForce += dt;
    if ((accMob += dt) >= 0.1) {
      accMob = 0;
      const a = mySnap(), j = JSON.stringify(a);
      if (j !== lastMob || mobForce >= 1) {
        lastMob = j; mobForce = 0;
        if (S.role === 'host') toReady({ t: 'mob', o: 0, a }); else toHost({ t: 'mob', a });
      }
    }
    if (S.role !== 'host') return;
    if ((accC += dt) >= 0.1 && K.chestDirty) { // 変わったチェストを配る
      accC = 0;
      for (const k of K.chestDirty()) toReady({ t: 'chest', k, s: K.chestGet(k) });
    }
    if ((accF += dt) >= 0.25) {
      accF = 0;
      const keys = new Set(K.furnKeys());
      for (const k of keys) {
        const F = K.furnGet(k), j = JSON.stringify(F);
        if (sentF.get(k) !== j) { sentF.set(k, j); toReady({ t: 'furn', k, F }); }
      }
      for (const k of [...sentF.keys()]) if (!keys.has(k)) { sentF.delete(k); toReady({ t: 'fdel', k }); }
    }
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
  N.onQuit = () => { if (S.role) leave(); clearAvatars(); };
  // 本体のチャット欄から送った発言 → つながっていれば、みんなへ（自分の画面には本体が出す）
  N.chatName = () => S.name || cleanName(loadName());
  N.chatSend = (raw) => {
    const text = cleanText(raw);
    if (!text) return;
    addLog((S.name || myName()) + ': ' + text, '#9fd');
    if (!online()) return;
    const msg = { t: 'chat', name: S.name || myName(), text };
    try { if (S.role === 'host') { for (const g of S.guests.values()) g.conn.send(msg); } else S.conn.send(msg); } catch (e) {}
  };

  // 遊んでいる間も開けるように、一時停止の画面に「マルチプレイ」ボタンを足す
  {
    const bk = $('back');
    if (bk && !$('mpp')) {
      const b = el('button', { class: 'b', id: 'mpp' }, 'マルチプレイ');
      b.onclick = () => { beep(); open(S.role ? 'mps' : 'mpm'); };
      if ($('pchat')) bk.before(b); // 本体に「チャット」ボタンがある時は、マルチプレイのボタンだけ足す
      else {
        const c = el('button', { class: 'b', id: 'mppc' }, 'チャット');
        c.onclick = () => { beep(); chatFromGame = true; renderLog(); open('mpt'); };
        bk.before(el('div', { class: 'row' }, b, c));
      }
    }
  }
})();
