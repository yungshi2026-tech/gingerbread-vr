# CREDITS（素材來源）

- 3D 函式庫：three.js（lib/，MIT，見 lib/THREE-LICENSE）
- 3D 模型、貼圖、極光、大部分音效：程式即時產生。
- **結尾聖誕老公公雪橇動畫（assets/sprites/sleigh.png，v0.5）**：Lottie 動畫「Reindeer on the run」（12 格逐格圖），
  用 tools/gen-sleigh.py 去白底、拿掉「HO HO HO」字、排成透明背景的連續動作圖。來源網站與授權：（待補）。
  圖載入失敗時，改用程式畫的發光剪影（雪橇＋5 隻麋鹿）。
- **鈴鐺聲（assets/sfx/jingle.mp3，v0.5）**：freesound_community「jingle bells」（Pixabay #107671），Pixabay Content License。用在雪橇飛過與屋外遠處的鈴聲。
- **煙火聲（assets/sfx/fireworks.mp3，v0.5）**：Dragon Studio「fireworks 08」（Pixabay #419026），Pixabay Content License。遊戲裡切成單發爆炸、依距離延遲與左右聲道播放。
- **背景音樂（assets/music/bgm.mp3，v0.5）**：mickeyscat「Jazz Christmas Theme（background music）」（Pixabay #644339），Pixabay Content License。
  已切掉頭尾靜音、音量統一到約 -16 LUFS；遊戲中循環播放、小聲襯托。
- **結尾音樂（assets/music/finale.mp3，v0.5）**：BombinSound「Christmas Celebration Event（logo version）」（Pixabay #637680），Pixabay Content License。
  按下煙火按鈕後播一次。mp3 載入失敗時，遊戲改用程式合成的音樂盒（公有領域曲調 Jingle Bells、Deck the Halls）。
- **語音（assets/voice/*.mp3，v0.6 起，2026-12-21）**：換成使用者提供的新配音（98 個檔；聖誕老公公 hohoho_1.mp3 不變）。
  只做了音量統一（約 -16 LUFS，峰值 -1.5 dBTP 以下）、轉成單聲道 24 kHz 64 kbps mp3，內容沒有剪接。
  使用者提供的原始檔在專案外的 `配音與對白/聖誕薑餅屋VR-新配音/new-audio/`。
- **舊語音（v0.5，已不使用）**：微軟台灣女聲 **zh-TW-HsiaoChenNeural（曉臻）**，透過 edge-tts（https://github.com/rany2/edge-tts ，
  使用 Microsoft Edge「大聲朗讀」的線上服務）事先產生，語速 +8%、音高 +2Hz。
  切掉頭尾靜音、音量統一（約 -16 LUFS）後轉成單聲道 24 kHz 32 kbps mp3。語音是預錄的，遊戲執行時不連網、不即時合成。
  **授權提醒**：edge-tts 不是微軟正式授權的商用 API，本專案只用於內部小型兒童課程。若要正式對外或商業使用，
  請改用 Azure 語音服務（同一個聲音）重新產生。產生腳本：tools/gen-voice.py；文字腳本：assets/voice/script.json。
  （v0.3～v0.4 用的是開源 CosyVoice2-0.5B「中文女」，Apache-2.0；v0.3.1 以前用 edge-tts zh-TW-HsiaoYuNeural。）
- **聖誕老公公「Ho ho ho, Merry Christmas」（assets/voice/hohoho_1.mp3）**：Dragon Studio 的音效「ho ho ho merry christmas」（Pixabay #439603），
  Pixabay Content License（可免費使用、不需標示作者）。已切掉尾端靜音、音量統一到約 -16 LUFS、轉單聲道。
- 祝福字貼圖（assets/text/merry.png，v0.5）：Noto Serif TC（Google，SIL Open Font License 1.1）預先畫成 PNG，產生腳本 tools/gen-merry.py。
