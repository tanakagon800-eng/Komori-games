// net.js — Komori craft マルチプレイ（骨組み）
// 本体（HTML）とは別ファイル。HTML と同じフォルダに置く。
// 本体が用意する接続口:
//   NETH.menu()                       メニューの「マルチプレイ」を押した時に呼ばれる
//   NETH.tick(dt)                     毎フレーム呼ばれる（dt は秒）
//   NETH.onBlock(x,y,z,v,古いv)       自分がブロックを変えた時に呼ばれる
//   KC.p / KC.yaw / KC.pitch / KC.play / KC.seed / KC.tod   今のゲームの状態（見るだけ）
//   KC.setBlock(x,y,z,v)              相手の操作を反映する（送り返されない）
//   KC.blockAt(x,y,z) / KC.toast(文字) / KC.scene / KC.cam / KC.THREE
(() => {
  'use strict';
  if (!window.NETH || !window.KC) return; // 本体が無ければ何もしない

  const N = window.NETH;
  const K = window.KC;

  // A1 の確認用: net.js が読み込まれていれば、この文言が出る
  N.menu = () => {
    K.toast('net.js 読み込み済み: マルチプレイは準備中です');
  };

  // 次のステップ以降で中身を作る（今は何もしない）
  N.tick = (dt) => {};
  N.onBlock = (x, y, z, v, oldV) => {};
})();
