# Ripple Overdrive（リプル・オーバードライブ）

粒を溜めて弾けさせ、波紋のように広がる連鎖で相手の色を飲み込む陣取りゲーム（2〜6人・オンライン対戦）。
ブラウザだけで遊べます。サーバーも登録も不要です（P2P通信）。

遊び方とルールは [ルールブック.md](ルールブック.md) を見てください。

---

## GitHub Pages で公開する手順（新しく作る場合）

1. GitHubで **Public** のリポジトリを `ripple-overdrive` という名前で作ります（「Add a README file」などのチェックは外す）。
2. 作ったリポジトリの画面で「uploading an existing file」を押し、ZIPを展開したフォルダの**中身**（`docs` フォルダや `README.md` など）をまとめてドラッグして、「Commit changes」を押します。
3. Settings → Pages を開き、Source を「Deploy from a branch」、Branch を `main`、フォルダを `/docs` にして Save。
4. 1〜5分後に `https://ユーザー名.github.io/ripple-overdrive/` で公開されます。

## 今のリポジトリ（はじけ陣地）の名前を変えて更新する手順

1. リポジトリの Settings → General → Repository name を `ripple-overdrive` に変えて「Rename」。
2. 「Add file」→「Upload files」から、ZIPを展開したフォルダの**中身**をまとめてドラッグし、「Commit changes」（同じ名前のファイルは上書きされます）。
3. Settings → Pages で、Branch が `main`、フォルダが `/docs` のままになっているか確認します。
4. 1〜5分後に `https://ユーザー名.github.io/ripple-overdrive/` で公開されます。
   - 前のアドレス（`…/リポジトリの前の名前/`）は転送されないことがあります。友達には新しいアドレスを送り直してください。
   - 新しいアドレスで表示されないときは、README.md を1文字直して Commit すると公開し直されます。
   - 記録・名前・作りかけの部屋はブラウザの `https://ユーザー名.github.io` ごとに保存されているので、**GitHubのユーザー名が同じなら、リポジトリ名を変えても引き継がれます**。

### このあと更新するとき

同じ名前のファイルを同じ場所に上書きアップロードするだけです（例：`docs/index.html`）。

---

## 開発者向け

```
npm install
npm test            # ロジックのテスト（node --test）
node build-web.js   # docs/index.html を作る（全部インラインの1ファイル）
npm run e2e         # Playwright の通しテスト（ローカル通信モード）
```

- `src/logic.js`：ゲームのルール（純粋関数。置く・まとめて置く・溜める・移す、連鎖、勝敗、ブラインド、チーム、壁）
- `src/host.js`：ホストの審判エンジン（正しい状態はホストだけが持つ。本人に見せてよい情報だけを送る）
- `src/net.js`：通信層（本番は Trystero／Nostr＋WebRTC、テストは BroadcastChannel）
- `src/app.js`：画面（textContent だけで表示）
- テスト用の切り替え：`index.html?net=local&who=a`（同じブラウザのタブ同士で通信。`who` ごとに保存領域を分ける）
- 保存のキーは前の版（はじけ陣地）と同じ `hajike.` で始まる名前のままです（記録を引き継ぐため）。
- 同梱ライブラリ：Trystero 0.22.0（MIT）を esbuild で1ファイルにまとめています（CDNは使いません）。
