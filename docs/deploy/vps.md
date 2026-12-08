# Стенд на VPS: как поднять для показа PayLink

Инструкция для владельца: по шагам, на свежем VPS с Ubuntu 24.04. Сайт работает за Cloudflare. Посетители — сотрудники
платёжного сервиса PayLink: они входят покупателем, мастером и оператором и проходят сделку от начала до конца.

- Спека — [`docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md`](../superpowers/specs/2026-12-07-vps-stand-paylink-design.md).
- Все действия на сервере выполняет команда [`deploy/vps/senim`](../../deploy/vps/senim). Её кладёт на сервер шаг 5.
- Пример памятки для PayLink — [`paylink-memo.md`](paylink-memo.md).

Сборок на сервере нет. Образы собирает GitHub Actions (`.github/workflows/v2.yml`) после пуша в `main` и зелёных проверок.
Образы с тегом `main` лежат в GHCR. Сервер их скачивает, а секреты и сертификаты создаёт у себя: в git и в CI их нет.

Это **стенд**, а не боевой сайт: вход, подпись и оплата на нём ненастоящие (раздел 9).

## Шпаргалка

Каталог стенда — `/opt/senim`. Все команды запускаются через `sudo`.

| Что | Команда |
|---|---|
| Первая установка комплекта | `sudo docker run --rm -v /opt/senim:/out ghcr.io/cemeteryplaya/senim-platform/tools:main install` |
| Создать секреты и сертификаты (один раз) | `sudo /opt/senim/senim init <домен>` |
| Запустить или обновить | `sudo /opt/senim/senim install`, затем `sudo /opt/senim/senim up` |
| Памятка для PayLink | `sudo /opt/senim/senim memo` |
| Пересеять стенд (данные стираются) | `sudo /opt/senim/senim reseed` |
| Сделать копию сейчас | `sudo /opt/senim/senim backup` |
| Восстановить из копии | `sudo /opt/senim/senim restore <набор>` |
| Журнал сервиса | `sudo /opt/senim/senim logs web` (следить за журналом: `sudo /opt/senim/senim logs web -f`) |
| Остановить (данные остаются) | `sudo /opt/senim/senim down` |

## 1. VPS и Docker

1. Возьмите VPS со следующими параметрами:
   - процессор x86-64 (Intel или AMD, **не ARM**): образы собраны только под `linux/amd64`;
   - 2 vCPU, 4 ГБ памяти, 40 ГБ диска;
   - Ubuntu 24.04 LTS;
   - публичный IPv4.

   Стенду нужно до 3 ГБ памяти. Образы занимают несколько гигабайт, а сервер хранит две версии: текущую и предыдущую.
2. Войдите на сервер по SSH так, как указал провайдер. Обновите систему:

   ```sh
   sudo apt update && sudo apt upgrade -y
   ```

3. Установите Docker Engine и плагин Compose по официальной инструкции:
   <https://docs.docker.com/engine/install/ubuntu/>, раздел «Install using the `apt` repository». Ubuntu 24.04 (Noble)
   там в списке поддерживаемых версий. Скопируйте команды со страницы, в том числе установку пакетов
   `docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin`.
4. Проверьте установку:

   ```sh
   sudo docker run hello-world
   sudo docker compose version
   ```

   Первая команда печатает приветствие, вторая — версию Compose.

## 2. SSH и межсетевой экран

Разрешите вход только по SSH:

```sh
sudo ufw allow 22
sudo ufw enable
sudo ufw status
```

Сначала выполните `allow 22`, а потом `enable`, иначе текущий вход по SSH оборвётся. Команды взяты из документации Ubuntu:
<https://ubuntu.com/server/docs/how-to/security/firewalls/>.

**Порт 443 в `ufw` открывать не нужно.** Docker публикует порты в обход `ufw`. Документация Docker, раздел
«Docker and ufw» (<https://docs.docker.com/engine/network/packet-filtering-firewalls/>), говорит, что трафик к опубликованному
порту контейнера «gets diverted before it goes through the ufw firewall settings». Поэтому `ufw` не защищает 443.

443 защищает Cloudflare Authenticated Origin Pulls (шаг 6.6). Edge принимает соединение только с клиентским сертификатом
Cloudflare: без него TLS-соединение обрывается. Postgres, NATS и mesh наружу не публикуются, они доступны только внутри
сети Docker.

## 3. Журналы Docker: ограничить размер

По умолчанию Docker журналы контейнеров не обрезает. Документация: «By default, no log-rotation is performed». Для
обычных серверов она рекомендует драйвер `local`, потому что он обрезает журналы сам
(<https://docs.docker.com/engine/logging/configure/>). Включите его **до первого запуска стенда**: на уже созданные
контейнеры настройка не действует.

```sh
sudo nano /etc/docker/daemon.json
```

Содержимое файла (если файл уже есть, добавьте только эту строку):

```json
{ "log-driver": "local" }
```

Сохраните файл (Ctrl+O, Enter, Ctrl+X) и перезапустите Docker:

```sh
sudo systemctl restart docker
```

Путь `/etc/docker/daemon.json` взят из справочника `dockerd` (<https://docs.docker.com/reference/cli/dockerd/>).

## 4. Доступ к образам (GHCR)

Пакеты в GHCR приватные, поэтому серверу нужен токен на чтение.

1. Создайте токен в GitHub по инструкции
   <https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens>
   (раздел «Creating a personal access token (classic)»). Путь в интерфейсе: фото профиля → **Settings** →
   **Developer settings** → **Personal access tokens** → **Tokens (classic)** → **Generate new token** →
   **Generate new token (classic)**.
   - **Note** — например, «VPS стенд: чтение образов».
   - **Expiration** — срок, например 90 дней. Запишите дату, когда токен истечёт.
   - Галочка только одна: **`read:packages`**. Документация GHCR: «Select the `read:packages` scope to download
     container images and read their metadata». Fine-grained токены GHCR не принимает: «GitHub Packages only supports
     authentication using a personal access token (classic)»
     (<https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry>).
   - Нажмите **Generate token** и сразу скопируйте токен.
2. Войдите в GHCR на сервере. Вход делается **через `sudo`**: `senim` работает от root и берёт учётные данные Docker
   пользователя root.

   ```sh
   read -rs CR_PAT            # вставьте токен и нажмите Enter (на экране он не отображается)
   echo "$CR_PAT" | sudo docker login ghcr.io -u <ваш логин GitHub> --password-stdin
   unset CR_PAT
   ```

   Должно появиться `Login Succeeded`. Токен хранится только в конфиге Docker пользователя root на сервере.
3. **Замена токена.** Когда срок истечёт, `install` и `up` упадут при скачивании образа с ошибкой вроде `unauthorized`
   или `denied`. Тогда создайте новый токен (пункт 1), повторите вход (пункт 2) и удалите старый токен в GitHub. Если токен
   утёк — сразу удалите его в GitHub и сделайте новый.

## 5. Установка комплекта и секретов

1. Разложите комплект: `compose.yaml`, конфиги Envoy, скрипты и саму команду `senim`. Docker сам создаст каталог
   `/opt/senim`, а команда закроет его правами `700`.

   ```sh
   sudo docker run --rm -v /opt/senim:/out ghcr.io/cemeteryplaya/senim-platform/tools:main install
   ```

2. Один раз создайте секреты и сертификаты стенда. Домен пишется без `https://`, без пути и порта, строчными буквами,
   например `stand.example.kz`:

   ```sh
   sudo /opt/senim/senim init <домен>
   ```

   Команда создаёт:
   - `stand.vars` — все секреты, права `600`;
   - `certs/` — CA стенда `senim-stand-ca` и сертификаты сервисов на 5 лет;
   - `postgres/init/` и `nats/nats.conf`;
   - пустые каталоги `tls/` и `backups/`.

   Повторный `init` откажет и ничего не перезапишет. Если `init` упал посередине, данных ещё нет: удалите каталог и
   начните с пункта 1:

   ```sh
   sudo rm -rf /opt/senim
   ```

3. **Сохраните секреты вне сервера.** Если потерять `stand.vars`, зашифрованные ИИН, БИН и IBAN в базе и в копиях
   расшифровать нельзя. Выведите два файла и сохраните их в менеджер паролей или другое надёжное место. Не отправляйте
   их в мессенджер и не кладите в git.

   ```sh
   sudo cat /opt/senim/stand.vars
   sudo cat /opt/senim/certs/ca-key.pem
   ```

## 6. Cloudflare

Ссылки ниже ведут на документацию Cloudflare. Названия пунктов меню взяты оттуда. Если панель выглядит иначе, сверьтесь
со страницей по ссылке.

### 6.1. Домен в Cloudflare

Добавьте домен: **Domains** → **Onboard a domain** → домен → **Continue** → тариф. Затем на сайте регистратора замените
NS-серверы домена на два NS-сервера Cloudflare. Если у домена включён DNSSEC, сначала выключите его у регистратора.
Документация: <https://developers.cloudflare.com/fundamentals/manage-domains/add-site/>.

Смена NS-серверов занимает время, поэтому сделайте этот шаг пораньше.

### 6.2. A-запись с прокси

**DNS** → **Records** → **Add record**:
- **Type** — `A`;
- имя — домен стенда (`@` для корня домена или имя поддомена);
- адрес — IPv4 сервера;
- **Proxy status** — **Proxied** (оранжевое облако).

Нажмите **Save**. Документация: <https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/>.

Запись AAAA (IPv6) не добавляйте: edge слушает только IPv4.

### 6.3. Сертификат Origin CA → `tls/origin.pem`, `tls/origin-key.pem`

Документация: <https://developers.cloudflare.com/ssl/origin-configuration/origin-ca/>.

1. Страница **Origin Server** → вкладка **Origin Certificates** → **Create Certificate**.
2. Выберите **Generate private key and CSR with Cloudflare**, тип ключа — RSA.
3. Имена (hostnames) оставьте как есть: по умолчанию сертификат покрывает корень домена и `*.<домен>`. Если стенд
   на поддомене второго уровня (например `a.b.example.kz`), добавьте имя стенда.
4. **Certificate Validity** — срок на ваш выбор, до 15 лет. Cloudflare не предупреждает об окончании срока: запишите дату.
5. **Create** → **Key Format** — **PEM**.
6. Ключ показывается **только на этом экране**. Не закрывайте его, пока не сохраните оба файла на сервере:

   ```sh
   sudo nano /opt/senim/tls/origin.pem        # вставить Origin Certificate, Ctrl+O, Enter, Ctrl+X
   sudo nano /opt/senim/tls/origin-key.pem    # вставить Private Key, Ctrl+O, Enter, Ctrl+X
   ```

7. Нажмите **OK**.

Права на эти файлы (`root:101`, `640`) `senim up` выставит сам.

### 6.4. Режим Full (strict)

Страница **SSL/TLS** → **Overview** → режим шифрования (encryption mode) — **Full (strict)**. В этом режиме Cloudflare
проверяет сертификат сервера, то есть Origin CA из шага 6.3. Документация:
<https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/>.

### 6.5. Always Use HTTPS

**SSL/TLS** → **Edge Certificates** → **Always Use HTTPS** — включить. Документация:
<https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/>. Порт 80 на сервере не
нужен: перевод с HTTP на HTTPS делает Cloudflare.

### 6.6. Authenticated Origin Pulls → `tls/origin-pull-ca.pem`

С этой настройкой Cloudflare предъявляет edge клиентский сертификат, а edge принимает только его. Тогда на сервер нельзя
прийти в обход Cloudflare и нельзя подделать IP посетителя в заголовке `CF-Connecting-IP`.

Стенд использует общий сертификат Cloudflare. В документации Cloudflare этот вариант называется **Global**. В спеке он
назван «зональным»: это одно и то же. Вариант **Zone-level** в документации — это загрузка своего сертификата, он для
боевого режима. Документация:
<https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/set-up/global/>.

1. Скачайте CA Cloudflare для origin pull (это не Origin CA из шага 6.3):

   ```sh
   sudo curl -fsSL https://developers.cloudflare.com/ssl/static/authenticated_origin_pull_ca.pem -o /opt/senim/tls/origin-pull-ca.pem
   ```

2. Страница **Origin Server** → вкладка **Authenticated Origin Pulls** → раздел **Global** → переключатель **On**.

Без этого переключателя Cloudflare не предъявит сертификат, edge оборвёт соединение, и сайт через Cloudflare не откроется.

Ограничение принято для стенда (спека 5.4): общий сертификат есть у всех клиентов Cloudflare. Запрос из чужой зоны
Cloudflare пройдёт mTLS, но edge ответит ему 421 по чужому имени хоста (`Host`), и в web такой запрос не попадёт. Для
боевого режима нужен свой сертификат (вариант Zone-level).

### 6.7. Выключить Email Address Obfuscation и Rocket Loader

Обе функции меняют разметку и скрипты страниц, и Next.js после этого работает с ошибками.

- **Security** → **Settings** (можно отфильтровать: **Client-side abuse**) → **Email Address Obfuscation** — **Off**.
  Документация: <https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/>.
- **Speed** → **Settings** → **Content Optimization** → **Rocket Loader** — **Off**. Документация:
  <https://developers.cloudflare.com/speed/optimization/content/rocket-loader/enable/>.

### 6.8. Правило частоты на вход и загрузку файлов (рекомендовано)

Стенд открытый: зарегистрироваться может любой. Правило частоты не даёт засыпать стенд запросами.

**Security rules** → **Create rule** → **Rate limiting rules**:
- **Rule name** — например «Стенд: вход и загрузка».
- **When incoming requests match** → **Edit expression**:

  ```text
  (http.request.uri.path eq "/login" or http.request.uri.path eq "/api/files/upload")
  ```

- **With the same characteristics** — **IP** (на бесплатном тарифе выбран заранее).
- **When rate exceeds**:
  - **Requests** — `30`;
  - **Period** — `10 seconds`.
- **Then take action** — **Block**.
- **For duration** — `10 seconds`.
- Нажмите **Deploy**.

Документация: <https://developers.cloudflare.com/waf/rate-limiting-rules/create-zone-dashboard/>.

Ограничения бесплатного тарифа (<https://developers.cloudflare.com/waf/rate-limiting-rules/>):
- одно правило;
- в условии — только путь (Path);
- счёт — по IP;
- период и блокировка — только по 10 секунд.

Сотрудники PayLink из одного офиса выходят в интернет с одного IP и делят один счётчик, поэтому порог не делайте низким.

### 6.9. HSTS: предупреждение

Web отдаёт заголовок `Strict-Transport-Security: max-age=63072000; includeSubDomains`, и edge его не снимает: домен
потом станет боевым. После первого захода по HTTPS браузер **два года** открывает по HTTPS этот домен **и все его
поддомены**. Если на поддомене нет HTTPS, браузер его не откроет. Отменить это для уже открывавших браузеров нельзя.

В Cloudflare HSTS отдельно включать не нужно. Подробнее о последствиях:
<https://developers.cloudflare.com/ssl/edge-certificates/additional-options/http-strict-transport-security/>.

## 7. Запуск и памятка

1. Проверьте, что в `tls/` три файла:

   ```sh
   sudo ls -l /opt/senim/tls
   ```

   Там должны быть `origin.pem`, `origin-key.pem` и `origin-pull-ca.pem`. Если какого-то нет, `senim up` остановится
   и назовёт файл.
2. Запустите стенд:

   ```sh
   sudo /opt/senim/senim up
   ```

   Первый запуск скачивает несколько гигабайт, это займёт время. Что делает команда:
   1. Скачивает образы.
   2. Выставляет права `tls/`.
   3. Поднимает сервисы и ждёт, пока они станут здоровы.
   4. Засевает стенд: только если база пуста.
   5. Проверяет web и edge изнутри, затем пробует `https://<домен>/api/v2/healthz` через Cloudflare. Если DNS и Cloudflare
      ещё не готовы, это только предупреждение: стенд внутри здоров.
   6. Печатает адрес и удаляет старые образы стенда.
3. Откройте `https://<домен>` в браузере и войдите. Код входа показывается на экране.
4. Напечатайте памятку для PayLink:

   ```sh
   sudo /opt/senim/senim memo
   ```

   В памятке:
   - адрес стенда;
   - телефоны засеянных покупателя, мастера и оператора;
   - маршрут сделки;
   - QR-код и ключ 2FA оператора стенда.

   Пример — [`paylink-memo.md`](paylink-memo.md). Ключ 2FA даёт вход оператором, поэтому пересылайте памятку **только
   PayLink**: скриншотом или текстом из терминала, по защищённому каналу.

## 8. Обслуживание

### Обновление

После пуша в `main` дождитесь зелёного прогона `v2` в GitHub Actions: задача `publish` ставит образам тег `main`. Затем:

```sh
sudo /opt/senim/senim install
sudo /opt/senim/senim up
```

- `install` скачивает новый образ `tools` и обновляет файлы комплекта. `stand.vars`, `certs/`, `tls/`, `backups/`,
  `postgres/`, `nats/` он не трогает.
- `up` сначала делает копию (набор), затем скачивает образы, применяет миграции и перезапускает сервисы. Стенд не
  пересевается.

`up` печатает строку для отката, например:

```text
senim: откат: SENIM_TAG=sha-1a2b3c4 senim restore 2026-12-20-1530 (надолго — SENIM_TAG=sha-1a2b3c4 в /opt/senim/stand.vars)
```

Запишите её.

### Откат обновления

Миграции идут только вперёд. Поэтому откат — это **прежняя ревизия образов и восстановление набора, сделанного перед
обновлением**. Всё, что появилось на стенде после этого набора, пропадёт. Подставьте значения из строки отката:

```sh
sudo env SENIM_TAG=sha-1a2b3c4 SENIM_PULL=0 /opt/senim/senim install
sudo env SENIM_TAG=sha-1a2b3c4 /opt/senim/senim restore 2026-12-20-1530
```

Первая команда возвращает прежний комплект. Образ прежней ревизии уже лежит на сервере: `up` перед обновлением ставит
текущим образам тег их ревизии. Локально эти образы хранятся до следующего `senim up`. Если их уже нет, `install` скажет,
что образа нет. Тогда уберите `SENIM_PULL=0`: образ скачается из GHCR, где хранятся 10 последних ревизий.

Чтобы следующие `up` не вернули `main`, впишите ревизию в `stand.vars`:

```sh
sudo nano /opt/senim/stand.vars   # строка SENIM_TAG=sha-1a2b3c4
```

Когда исправление выйдет, верните `SENIM_TAG=main` и обновите стенд, как в разделе «Обновление».

### Пересев после показа

Маршрутная заявка в памятке одна. После того как PayLink прошёл сделку, пересейте стенд:

```sh
sudo /opt/senim/senim reseed
```

**Все данные стенда стираются.** Для подтверждения команда просит ввести домен стенда. Без терминала (в скрипте):

```sh
sudo env SENIM_CONFIRM=<домен> /opt/senim/senim reseed
```

После пересева секреты 2FA оператора прежние, и памятка остаётся верной.

### Резервные копии

- **Ночные копии.** Каждую ночь в 03:00 по Алматы создаётся набор `/opt/senim/backups/<ГГГГ-ММ-ДД-ЧЧММ>/`. В нём:
  - `web.dump` и `identity.dump` — базы;
  - `storage.tar.gz` — файлы;
  - `manifest` — время и тег образов. Ревизии образов (`sha-…`) пишут только наборы, которые сделали `senim up` и
    `senim backup`; в ночных наборах их нет.

  Хранятся 7 последних наборов. `senim up` при каждом обновлении делает ещё один набор.
- **Копия сейчас:** `sudo /opt/senim/senim backup`.
- **Список наборов:** `sudo ls /opt/senim/backups`.
- **Восстановление:**

  ```sh
  sudo /opt/senim/senim restore 2026-12-20-0300
  ```

  Команда останавливает edge, cron, web, mesh и identity, восстанавливает обе базы и файлы целиком и поднимает стенд.
  Пока идёт восстановление, сайт недоступен.
- **Что в копиях открыто.** Зашифрованы только ИИН, БИН и IBAN: расшифровать их можно только ключами из `stand.vars`.
  ФИО, телефоны, чаты и файлы в копиях открыты. Для показа достаточно копий на диске сервера. Если выносите копии
  с сервера — только зашифрованным архивом.

### Свободное место

```sh
df -h /
sudo docker system df
sudo du -sh /opt/senim/backups
```

- Старые образы стенда `senim up` удаляет сам: остаются текущая версия и версия из последнего набора копий.
- Осиротевшие образы (без тега) удаляет команда `sudo docker image prune`.
- Если места мало, удалите самые старые наборы копий: `sudo rm -rf /opt/senim/backups/<набор>`.
- Стенд открытый, и регистрации и загрузки файлов занимают место. Проверяйте `df -h /` хотя бы раз в неделю.

### Журналы и состояние

```sh
sudo docker ps                       # все контейнеры и их здоровье (healthy)
sudo /opt/senim/senim logs web       # последние 200 строк web
sudo /opt/senim/senim logs edge
sudo /opt/senim/senim logs cron      # фоновые задачи: строка «cron: GET … — 200» каждые 10 минут
sudo /opt/senim/senim logs backup    # ночные копии
```

### Сроки, которые нужно помнить

| Что | Срок | Что сделать |
|---|---|---|
| Сертификаты стенда (`certs/`, CA `senim-stand-ca`) | 5 лет с `init` | стенд рассчитан на время до боевого запуска; новый `init` — только с новым каталогом (данные не переносятся) |
| Сертификат Origin CA (`tls/origin.pem`) | выбран в шаге 6.3 (до 15 лет) | Cloudflare не предупреждает: выпустить новый (6.3), положить в `tls/`, `sudo /opt/senim/senim up` |
| Токен GHCR | выбран в шаге 4 | новый токен и `docker login` (шаг 4) |

### Остановка

```sh
sudo /opt/senim/senim down
```

Данные и тома остаются. Запустить снова: `sudo /opt/senim/senim up`.

## 9. Что на стенде не боевое

- **Вход** — мок: SMS не отправляется, код показывается на экране входа. Рядом с кодом стоит пометка: «Это тестовый
  стенд: не вводите настоящие ИИН, IBAN и документы».
- **Подпись** оферты и акта — мок, юридической силы нет.
- **Оплата** — мок: деньги не списываются и не выплачиваются. Почта — тоже мок.
- **Данные** — фиктивные, из сида стенда. Реквизиты засеянных мастеров выдуманы, но проходят проверку контрольной
  суммы, поэтому реестр субмерчантов (`/operator/submerchants`) не пустой.
- **`robots.txt`** — `Disallow: /`: стенд закрыт для поисковиков.
- **Регистрация открыта:** зарегистрироваться может любой посетитель (решение владельца). Поэтому нужны правило частоты
  (6.8) и контроль места.
- **Режим `APP_ENV=staging`, `STAND_OPEN=true`.** Боевой режим (`prod`) на этом стенде не запустится: что ему мешает —
  [`docs/prod-readiness.md`](../prod-readiness.md).

Деньги клиентов через счета ТОО не проходят ни на стенде, ни в бою. Оплату и выплату делает платёжный партнёр, платформа
только фиксирует операции.

## 10. Если что-то не так

| Признак | Где смотреть |
|---|---|
| `senim: запустите через sudo` | команда запущена без `sudo` |
| `unauthorized` / `denied` при скачивании образа | токен GHCR истёк или вход сделан без `sudo` (шаг 4) |
| `senim: нет /opt/senim/tls/…` | не хватает файла Cloudflare (6.3, 6.6) |
| `<сервис>: healthcheck — unhealthy` | `sudo /opt/senim/senim logs <сервис>` |
| Предупреждение про `https://<домен>/api/v2/healthz` | DNS ещё не переключился, запись не Proxied (6.2), режим не Full (strict) (6.4) или выключен Authenticated Origin Pulls (6.6) |
| Cloudflare показывает страницу ошибки 5xx | то же; плюс `sudo /opt/senim/senim logs edge` |
| Страницы с ошибками скриптов, кнопки не работают | Rocket Loader или Email Address Obfuscation включены (6.7) |
| На стенде не меняются статусы по времени, не уходят уведомления | `sudo /opt/senim/senim logs cron`: код ответа должен быть `200` |

## Приложение: переменные `senim` и разовые команды

- `SENIM_DIR` — каталог стенда (по умолчанию `/opt/senim`).
- `SENIM_PULL=0` — не скачивать образы (`install`, `up`).
- `SENIM_HTTPS_BIND` — адрес edge на сервере (по умолчанию `0.0.0.0:443`).
- `SENIM_CONFIRM=<домен>` — подтверждение `reseed` без терминала.
- `SENIM_TAG`, `SENIM_IMAGE_PREFIX`, `SENIM_DOMAIN` берутся из `stand.vars`. Переменная окружения важнее файла.
- Передавать переменные через `sudo`: `sudo env ИМЯ=значение /opt/senim/senim …`.

Отдельной обёртки для разовых команд identity (`mfa-reset`, `grant-admin`) нет. Их запускает тот же compose с теми же
параметрами, что у `senim`:

```sh
sudo docker compose -p senim --project-directory /opt/senim -f /opt/senim/compose.yaml --env-file /opt/senim/stand.vars run --rm --no-deps identity <команда> …
```
