# おさかなレース

3 さいから あそべる、おさかなの レース よそう ゲーム。
ランダムな 4 ひきから「いちばんに なる こ」を えらぶと、うみの なかで じどうで レースが はじまります。
レースちゅうに 1 かいだけ「びゅーん！」で おうえんできます（がめんの どこを おしても OK）。キラキラ ひかったら チャンス！

- three.js + [Fish Kit](src/vendor/FISH-KIT-LICENSE.txt)（CC0）の 23 しゅの さかなと、[Squid & Shrimp Kit](src/vendor/SQUID-KIT-LICENSE.txt)（CC0）の アオリイカ
- UI は Material 3 Expressive
- スマホの たて がめん むけ（よこ がめん にも たいおう）

設計の詳細は [docs/DESIGN.md](docs/DESIGN.md)。

## 開発

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # dist/ に出力
npm run preview  # ビルド結果を確認
```

魚のデータは前もって焼き込んであります（`public/fish/`, `public/thumbs/`）。作り直し方は [docs/DESIGN.md](docs/DESIGN.md) の「魚を足す・変えたとき」。

## 公開（GitHub Pages）

`.github/workflows/deploy.yml` が、`main` への push で `dist/` を GitHub Pages に公開します（ほかのブランチはビルドのみ）。
最初に一度だけ、リポジトリの **Settings → Pages → Source** を **GitHub Actions** にしてください。

## ライセンス

- 魚のモデル・画像・`src/vendor/fish-kit.js`：CC0 1.0（Fish Kit）
- イカのデータ・画像・`src/vendor/squid-kit.js`：CC0 1.0（Squid & Shrimp Kit）
- three.js：MIT
- M PLUS Rounded 1c：SIL Open Font License 1.1
