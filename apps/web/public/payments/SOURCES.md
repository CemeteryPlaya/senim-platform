# Знаки платёжных систем в подвале сайта

Файлы — официальные, скачаны у правообладателей 01.12.2026 и не изменялись (ни перерисовки, ни перекраски). Если банк
или платёжный партнёр пришлёт свой набор — заменить файлы с теми же именами; знак без файла в подвал не попадает
(`src/app/(app)/_shell/payment-marks.ts`).

| Файл | Что это | Тема | Источник |
| --- | --- | --- | --- |
| `visa.svg` | Visa Brand Mark, Visa Blue (`#1434CB`) — «Visa Brand Mark Blue», SVG, оригинал | светлая | Visa Brand Center, коллекция «Brand Mark»: https://brand.visa.com/d/jRrXyxW9FN93/logos/collection/85 («Download original») |
| `visa-white.svg` | Visa Brand Mark, белый — «Brand Mark White», SVG, оригинал | тёмная | там же: https://brand.visa.com/d/jRrXyxW9FN93/logos/collection/85 |
| `mastercard.svg` | Mastercard Symbol (знак приёма), `ma_symbol.svg` из архива `mc_symbol_SVG.zip` | обе (полноцветный символ допускается на светлом и тёмном фоне) | Mastercard Brand Center, Download Artwork: https://www.mastercard.com/brandcenter/us/en/download-artwork.html → https://www.mastercard.com/content/dam/brandcenter/assets/downloads/mc_symbol_SVG.zip |
| `mastercard-id-check.svg` | Mastercard Identity Check, горизонтальный, RGB, позитив — `mc_idcheck_hrz_rgb_pos.svg` | светлая | Mastercard Brand Center, «Mastercard Identity Check — templates and requirements»: https://www.mastercard.com/content/dam/brandcenter/assets/downloads/mc_identity_check.zip |
| `mastercard-id-check-dark.svg` | Mastercard Identity Check, горизонтальный, RGB, негатив — `mc_idcheck_hrz_rgb_rev.svg` | тёмная | там же: https://www.mastercard.com/content/dam/brandcenter/assets/downloads/mc_identity_check.zip |

## Чего нет

- **Visa Secure** (`visa-secure.svg`). Знак выдаётся только через VDAM (https://visa.frontify.com/document/107 — вход для
  клиентов и партнёров Visa); в публичном Brand Center его нет. Взять у банка-эквайера, платёжного партнёра или
  представителя Visa (VDAM@visa.com). Пока файла нет, знаки 3-D Secure (Visa Secure и Mastercard ID Check) в подвале не
  показываются оба: по правилам Visa при показе знака другой программы 3-D Secure знак Visa Secure обязателен и равен ему
  по размеру и цвету.

## Правила использования (кратко)

- Visa: на светлом фоне — только Visa Blue, на тёмном — только белый; не растягивать, не менять; поле вокруг знака ≥ высоты
  «V», когда возможно. Visa Brand Standards (Sept 2025):
  https://corporate.visa.com/content/dam/VCOM/corporate/about-visa/documents/visa-brand-standards-sept2025.pdf
- Visa Secure: ширина 60–155 px, поле — половина высоты синего прямоугольника; один раз на странице; не как знак приёма;
  не переводить слова «Visa» и «Secure». Visa Secure Brand Standards (Sept 2025):
  https://corporate.visa.com/content/dam/VCOM/corporate/about-visa/documents/visa-secure-brand-standards-sept2025.pdf
- Mastercard Symbol: только полноцветный, файл не изменять (`mc_symbol_web-artwork_qrg_210112.pdf` в архиве).
- Mastercard ID Check: на экране не меньше 90 px по ширине (горизонтальный), поле — половина высоты символа; отдельно от
  знаков приёма; Mastercard рассматривает и одобряет размещение на сайте мерчанта (`mc_idcheck_guidelines_210105.pdf` в
  архиве).
- Скачивание у Mastercard означает согласие с Mastercard Artwork Download Agreement.
