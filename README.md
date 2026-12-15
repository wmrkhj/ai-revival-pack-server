# AI 부활팩 연결 서버 (공개 소스)

AI 부활팩 앱의 「AI와 연결」 기능이 쓰는 연결 서버 코드입니다. Cloudflare Workers 위에서 돌아가는 파일 하나(`worker.js`)예요.
누구나 이 코드를 읽고, 앱 설명서의 약속이 코드와 같은지 직접 확인할 수 있도록 공개합니다.

## 코드에서 확인할 수 있는 것
- **잠가서 보관:** 저장할 때 사용자 개인 열쇠로 만든 AES-GCM 열쇠로 잠가 넣어요. 서버(KV)에는 잠긴 덩어리만 남고, 열쇠는 저장하지 않아요.
- **보관 기간:** 대화 · 작업 시작 문구 모두 30일 뒤 자동으로 지워져요(2026-12-11부터 · 전엔 시작 문구 90일)(`TTL` · `TTL_STATE`).
- **열쇠 둘:** AI에게 주는 연결 주소에는 저장만 할 수 있는 열쇠가 들어 있어요. 저장된 대화를 받아 가는 주인 열쇠는 사용자의 앱 안에만 있어요.
- **저장 과속 막기:** 한 사람당 10분에 60번까지만 저장을 받아요(`RL_MAX` · `RL_WIN`).
- **기록 안 남김:** 코드에 요청 내용을 기록하는 줄(`console.*`)이 없어요.
- **앱 새 판 확인:** 앱 화면 새 판은 개발자 서명(Ed25519)이 맞을 때만 받아요. 코드에는 공개 열쇠(`APP_PUB`)만 있어요.

## 운영 설정 (코드 밖)
- Cloudflare 대시보드의 Workers 로그(Logs) · 추적(Traces) · Issues: **꺼짐**
- Logpush 작업: **없음**
- (2026-12-11 개발자 대시보드에서 확인)

## 코드만으로는 확인할 수 없는 것 (정직하게)
- 지금 서버에 올라가 있는 코드가 이 파일과 정확히 같은지는, 이 저장소만 봐서는 알 수 없어요. 코드를 바꾸면 이 저장소도 함께 고칩니다.
- Cloudflare가 자기 서비스 운영을 위해 남기는 기본 기록(요청 수 같은 통계)은 이 코드와 상관없이 있을 수 있어요.

---

# AI Revival Pack — connection server (public source)

The single Cloudflare Worker (`worker.js`) behind the app's “Connect AI” feature, published so anyone can check the app's privacy promises against the code: AES-GCM encryption with a per-user key that is never stored, 30-day auto-expiry (start text was 90 days before 2026-12-11), separate save-only and owner keys, rate limit of 60 saves per 10 minutes, no request logging in code, and signed (Ed25519) app updates. Dashboard logs, traces and Logpush are off (checked 2026-12-11). Whether the deployed code is byte-identical to this file cannot be proven from this repository alone.

## 라이선스 · 이름 (License · Name)

- 이 저장소의 서버 코드(`worker.js`)는 **Apache License 2.0**으로 공개합니다 — 읽고, 고치고, 다시 써도 됩니다. 전문은 `LICENSE` 파일.
- **AI 부활팩 앱 본체 소스는 이 저장소에 없고, 공개하지 않습니다.**
- 「AI 부활팩」 · 「AI Revival Pack」 · 「META128」 이름과 로고는 이 라이선스에 들어 있지 않아요. 허락 없이 제품 이름이나 광고에 쓰지 마세요 (Apache-2.0 제6조).

- The server code in this repository (`worker.js`) is released under the **Apache License 2.0** (see `LICENSE`).
- **The AI Revival Pack app source is not in this repository and is not open source.**
- The names “AI 부활팩”, “AI Revival Pack” and “META128” and their logos are not licensed; do not use them for your product or promotion without permission (Apache-2.0, Section 6).
