// Перевод страницы на английский и немецкий: язык браузера (ru/uk/be/kk — по-русски, de — по-немецки, остальным — английский).
(function () {
  var l = String((navigator.languages && navigator.languages[0]) || navigator.language || 'en').toLowerCase().slice(0, 2);
  var lang = ['ru', 'uk', 'be', 'kk'].indexOf(l) >= 0 ? 'ru' : l === 'de' ? 'de' : 'en';
  window.ZV_SITE_LANG = lang;
  // [русский, английский, немецкий]
  var R = [
    ['Созвон', 'Zvonok', 'Zvonok'],
    ['голос, чат и файлы для своих', 'voice, chat and files for friends', 'Sprachchat, Text und Dateien für Freunde'],
    ['Вас пригласили в Созвон', 'You’re invited to Zvonok', 'Du wurdest zu Zvonok eingeladen'],
    ['Голосовые комнаты, чат и файлы на своём сервере компании. Регистрация не нужна — придумайте ник, и вы внутри.', 'Voice rooms, chat and files on your group’s own server. No sign-up — pick a nickname and you’re in.', 'Sprachräume, Chat und Dateien auf dem eigenen Server deiner Gruppe. Keine Registrierung — Nickname wählen und los.'],
    ['Открыть Созвон', 'Open Zvonok', 'Zvonok öffnen'],
    ['Скачать для Windows', 'Download for Windows', 'Für Windows herunterladen'],
    ['Скачать для Android', 'Download for Android', 'Für Android herunterladen'],
    ['Нет Созвона?', 'Don’t have Zvonok?', 'Noch kein Zvonok?'],
    ['Скачайте', 'Download', 'Lade'],
    ['и запустите установщик.', 'and run the installer.', 'herunter und starte den Installer.'],
    ['Вернитесь сюда и нажмите', 'Come back here and press', 'Komm hierher zurück und tippe auf'],
    ['«Открыть Созвон»', '“Open Zvonok”', '„Zvonok öffnen“'],
    ['Введите ник — подключение произойдёт само.', 'Enter a nickname — it connects automatically.', 'Gib einen Nickname ein — die Verbindung startet von selbst.'],
    ['Приглашение хранится только в этой ссылке и не отправляется на GitHub. Не публикуйте её — она даёт доступ к серверу.', 'The invite lives only in this link and is never sent to GitHub. Don’t post it publicly — it gives access to the server.', 'Die Einladung steckt nur in diesem Link und wird nicht an GitHub gesendet. Nicht öffentlich teilen — sie gibt Zugang zum Server.'],
    ['Возможности', 'Features', 'Funktionen'],
    ['Как начать', 'Get started', 'Loslegen'],
    ['Свой сервер', 'Own server', 'Eigener Server'],
    ['Вопросы', 'FAQ', 'FAQ'],
    ['на своём сервере', 'on your own server', 'auf deinem Server'],
    ['Голосовые комнаты, видеозвонки, чат и трансляция экрана для друзей. Без регистрации и рекламы: всё хранится на вашем сервере за пару сотен рублей в месяц.', 'Voice rooms, video calls, chat and screen sharing for friends. No sign-up, no ads: everything lives on your own server for a few dollars a month.', 'Sprachräume, Videoanrufe, Chat und Bildschirmübertragung für Freunde. Ohne Registrierung und Werbung: alles liegt auf deinem eigenen Server für ein paar Euro im Monat.'],
    ['установщик .exe', '.exe installer', '.exe-Installer'],
    ['файл .apk', '.apk file', '.apk-Datei'],
    ['Бесплатно, с открытым кодом. Обновляется само.', 'Free and open source. Updates itself.', 'Kostenlos und Open Source. Aktualisiert sich selbst.'],
    ['Что умеет', 'What it does', 'Was es kann'],
    ['Если друг уже поставил сервер — достаточно его ссылки.', 'If a friend already runs a server, their link is all you need.', 'Wenn ein Freund schon einen Server hat, reicht sein Link.'],
    ['Получите ссылку', 'Get a link', 'Link bekommen'],
    ['Попросите у друга ссылку-приглашение или QR-код — их делают в приложении кнопкой «Пригласить».', 'Ask a friend for an invite link or QR code — they make one with the “Invite” button in the app.', 'Bitte einen Freund um einen Einladungslink oder QR-Code — den erstellt er in der App mit „Einladen“.'],
    ['Установите Созвон', 'Install Zvonok', 'Zvonok installieren'],
    ['Откройте ссылку: страница предложит скачать приложение для Windows или Android. Права администратора не нужны.', 'Open the link: the page offers the app for Windows or Android. No admin rights needed.', 'Öffne den Link: Die Seite bietet die App für Windows oder Android an. Keine Admin-Rechte nötig.'],
    ['Введите ник', 'Pick a nickname', 'Nickname wählen'],
    ['Созвон сам подхватит приглашение. Никаких почт, паролей и регистраций.', 'Zvonok picks up the invite by itself. No emails, passwords or sign-ups.', 'Zvonok übernimmt die Einladung selbst. Keine E-Mails, Passwörter oder Registrierung.'],
    ['Свой сервер за 5 минут', 'Your own server in 5 minutes', 'Eigener Server in 5 Minuten'],
    ['Нужен самый дешёвый VPS у любого хостера: Ubuntu 22.04 или 24.04, 1 ядро, 1 ГБ памяти и белый IPv4-адрес. Обычно это 150–400 ₽ в месяц.', 'You need the cheapest VPS from any host: Ubuntu 22.04 or 24.04, 1 core, 1 GB RAM and a public IPv4 address. Usually $2–5 a month.', 'Du brauchst den günstigsten VPS bei einem beliebigen Anbieter: Ubuntu 22.04 oder 24.04, 1 Kern, 1 GB RAM und eine öffentliche IPv4-Adresse. Meist 2–5 € im Monat.'],
    ['проще всего', 'easiest', 'am einfachsten'],
    ['Из приложения', 'From the app', 'Aus der App'],
    ['Установите Созвон на Windows.', 'Install Zvonok on Windows.', 'Installiere Zvonok unter Windows.'],
    ['Нажмите «Добавить сервер → Свой сервер».', 'Click “Add server → Own server”.', 'Klicke auf „Server hinzufügen → Eigener Server“.'],
    ['Введите IP и пароль от VPS из письма хостера.', 'Enter the VPS IP and password from your host’s email.', 'Gib IP und Passwort des VPS aus der Mail deines Anbieters ein.'],
    ['Созвон сам всё установит и сделает вас владельцем сервера. Пароль от VPS никуда не сохраняется.', 'Zvonok installs everything and makes you the server owner. The VPS password is never stored.', 'Zvonok installiert alles und macht dich zum Eigentümer des Servers. Das VPS-Passwort wird nirgends gespeichert.'],
    ['для тех, кто умеет SSH', 'for SSH users', 'für SSH-Kenner'],
    ['Одной командой', 'One command', 'Ein Befehl'],
    ['Зайдите на сервер по SSH и выполните:', 'Log in to the server over SSH and run:', 'Melde dich per SSH am Server an und führe aus:'],
    ['Копировать', 'Copy', 'Kopieren'],
    ['Скопировано', 'Copied', 'Kopiert'],
    ['В конце появятся ссылка-приглашение для друзей и ссылка владельца для вас.', 'At the end you get an invite link for friends and an owner link for yourself.', 'Am Ende bekommst du einen Einladungslink für Freunde und einen Eigentümer-Link für dich.'],
    ['Как установить на Android?', 'How do I install on Android?', 'Wie installiere ich es auf Android?'],
    ['Скачайте файл .apk и откройте его. Телефон спросит, можно ли ставить приложения из браузера — разрешите. Звонки и сообщения приходят и в свёрнутом приложении. Новые версии Созвон предлагает сам — установка в одно касание.', 'Download the .apk file and open it. Your phone will ask whether apps can be installed from the browser — allow it. Calls and messages arrive even when the app is minimized. Zvonok offers new versions itself — one tap to install.', 'Lade die .apk-Datei herunter und öffne sie. Das Handy fragt, ob Apps aus dem Browser installiert werden dürfen — erlaube es. Anrufe und Nachrichten kommen auch bei minimierter App an. Neue Versionen bietet Zvonok selbst an — Installation mit einem Tippen.'],
    ['Windows пишет «Система Windows защитила ваш компьютер»', 'Windows says “Windows protected your PC”', 'Windows meldet „Der Computer wurde durch Windows geschützt“'],
    ['Так Windows реагирует на программы без платной подписи. Нажмите', 'That’s how Windows treats apps without a paid signature. Click', 'So reagiert Windows auf Programme ohne kostenpflichtige Signatur. Klicke auf'],
    ['«Подробнее» → «Выполнить в любом случае»', '“More info” → “Run anyway”', '„Weitere Informationen“ → „Trotzdem ausführen“'],
    ['. Код приложения открыт и лежит на GitHub.', '. The app’s code is open on GitHub.', '. Der Code der App ist offen auf GitHub.'],
    ['Что если переустановить приложение?', 'What if I reinstall the app?', 'Was, wenn ich die App neu installiere?'],
    ['Откройте ссылку-приглашение ещё раз. Владельцу сервера достаточно «Настройки → Сервер и приглашение → Войти как владелец» и пароля владельца.', 'Open the invite link again. The server owner just goes to “Settings → Server & invite → Sign in as owner” and enters the owner password.', 'Öffne den Einladungslink erneut. Der Eigentümer geht auf „Einstellungen → Server & Einladung → Als Eigentümer anmelden“ und gibt das Eigentümer-Passwort ein.'],
    ['Кто видит мои сообщения?', 'Who can see my messages?', 'Wer sieht meine Nachrichten?'],
    ['Только участники вашего сервера. Сообщения и файлы хранятся на сервере того, кто его поставил, а не у нас или GitHub. Голос и видео шифруются.', 'Only members of your server. Messages and files are stored on the server of whoever set it up — not with us or GitHub. Voice and video are encrypted.', 'Nur Mitglieder deines Servers. Nachrichten und Dateien liegen auf dem Server dessen, der ihn eingerichtet hat — nicht bei uns oder GitHub. Audio und Video sind verschlüsselt.'],
    ['Сколько человек выдержит сервер?', 'How many people can a server handle?', 'Wie viele Leute schafft ein Server?'],
    ['Самого дешёвого VPS хватает на компанию из 10–20 человек. Голос обычно идёт напрямую между участниками, через сервер — только если напрямую не получается.', 'The cheapest VPS is enough for a group of 10–20 people. Voice usually goes directly between people, and through the server only when a direct connection fails.', 'Der günstigste VPS reicht für eine Gruppe von 10–20 Leuten. Audio läuft meist direkt zwischen den Teilnehmern, über den Server nur, wenn direkt nicht klappt.'],
    ['Не подключается', 'Can’t connect', 'Keine Verbindung'],
    ['Проверьте, что ссылка свежая: владелец мог сделать новую. Если не открывается ни у кого — сервер выключен. Иногда помогает мобильный интернет или VPN.', 'Make sure the link is current: the owner may have made a new one. If it doesn’t work for anyone, the server is down. Mobile data or a VPN sometimes helps.', 'Prüfe, ob der Link aktuell ist: Der Eigentümer hat vielleicht einen neuen erstellt. Klappt es bei niemandem, ist der Server aus. Manchmal hilft mobiles Internet oder ein VPN.'],
    ['Созвон — бесплатно и с открытым кодом', 'Zvonok — free and open source', 'Zvonok — kostenlos und Open Source'],
    ['Все версии', 'All versions', 'Alle Versionen'],
    ['Голос, чат и файлы для своих. Приглашение в Созвон.', 'Voice, chat and files for friends. An invite to Zvonok.', 'Sprachchat, Text und Dateien für Freunde. Eine Einladung zu Zvonok.'],
    ['Окно Созвона: комнаты, видеозвонок и чат', 'Zvonok window: rooms, voice and chat', 'Zvonok-Fenster: Räume, Sprachchat und Chat'],
    ['Вход в ваш аккаунт Созвона', 'Sign in to your Zvonok account', 'Anmeldung bei deinem Zvonok-Konto'],
    ['Откройте Созвон — он войдёт под тем же ником, с вашими серверами. Никому не пересылайте эту ссылку.', 'Open Zvonok — it signs in with the same nickname and your servers. Don’t forward this link to anyone.', 'Öffne Zvonok — es meldet sich mit deinem Nickname und deinen Servern an. Leite diesen Link an niemanden weiter.'],
    ['Нет Созвона? <b>Скачайте</b> APK и откройте его — телефон попросит разрешить установку из браузера.', 'Don’t have Zvonok? <b>Download</b> the APK and open it — your phone will ask to allow installs from the browser.', 'Noch kein Zvonok? <b>Lade</b> die APK herunter und öffne sie — das Handy fragt nach der Erlaubnis zur Installation aus dem Browser.'],
    ['Приглашение скопировано — Созвон подхватит его сам после установки', 'Invite copied — Zvonok will pick it up after installing', 'Einladung kopiert — Zvonok übernimmt sie nach der Installation'],
    ['Если ничего не открылось — сначала скачайте и установите Созвон', 'If nothing opened, download and install Zvonok first', 'Wenn sich nichts geöffnet hat, lade Zvonok zuerst herunter und installiere es'],
    ['Созвоны для своих', 'Calls with friends', 'Calls mit Freunden'],
    ['на своём сервере', 'on your own server', 'auf deinem eigenen Server'],
    ['Голос, видео и чат для компании друзей. Сервер ваш, реклама и чужие глаза — нет.', 'Voice, video and chat for your group of friends. Your server — no ads, no prying eyes.', 'Sprache, Video und Chat für deine Freunde. Dein Server — ohne Werbung und fremde Blicke.'],
    ['Русский · English · Deutsch', 'Русский · English · Deutsch', 'Русский · English · Deutsch'],
    ['Чистый голос', 'Clean voice', 'Klare Stimme'],
    ['Видео и экран', 'Video and screen', 'Video und Bildschirm'],
    ['Удобный чат', 'Handy chat', 'Praktischer Chat'],
    ['Вместе веселее', 'Better together', 'Zusammen mehr Spaß'],
    ['Для игр', 'For gaming', 'Fürs Gaming'],
    ['События', 'Events', 'Events'],
    ['Несколько серверов', 'Multiple servers', 'Mehrere Server'],
    ['Компьютер и телефон', 'Computer and phone', 'Computer und Handy'],
    ['Своё и под замком', 'Private and locked down', 'Privat und geschützt'],
    ['Opus 96 кбит/с без пережатия, шумоподавление на нейросети, громкость каждого до 300%, «нажми и говори» прямо в игре.', 'Opus at 96 kbps with no over-compression, AI noise suppression, per-person volume up to 300%, push to talk that works in games.', 'Opus mit 96 kbit/s ohne Überkomprimierung, KI-Rauschunterdrückung, Lautstärke pro Person bis 300 %, Push-to-Talk auch im Spiel.'],
    ['Видеозвонки один на один и в группе, камеры можно двигать и растягивать. Трансляция экрана в 1080p или 60 к/с со звуком.', 'One-on-one and group video calls; cameras can be moved and resized. Screen sharing in 1080p or 60 fps with sound.', 'Videoanrufe zu zweit und in der Gruppe, Kameras lassen sich verschieben und vergrößern. Bildschirmübertragung in 1080p oder 60 fps mit Ton.'],
    ['Ответы, пересылка, реакции, опросы, закреплённые сообщения и поиск. Свои эмодзи и стикеры сервера, голосовые, файлы до 500 МБ.', 'Replies, forwarding, reactions, polls, pinned messages and search. Custom server emoji and stickers, voice messages, files up to 500 MB.', 'Antworten, Weiterleiten, Reaktionen, Umfragen, angeheftete Nachrichten und Suche. Eigene Emojis und Sticker, Sprachnachrichten, Dateien bis 500 MB.'],
    ['Смотрите YouTube или фильм с компьютера вместе — камеры друзей поверх, громкость и качество у каждого свои. Звуковая панель, шёпот одному, запись разговора.', 'Watch YouTube or a movie from your computer together, with friends’ cameras on top; everyone sets their own volume and quality. Soundboard, whispers, call recording.', 'Schaut YouTube oder einen Film vom eigenen PC zusammen – mit den Kameras der anderen darüber, Lautstärke und Qualität stellt jeder selbst ein. Soundboard, Flüstern, Aufnahme.'],
    ['Оверлей поверх игры показывает, кто говорит. Статус «Не беспокоить» глушит уведомления, «Отошёл» включается сам.', 'An in-game overlay shows who is talking. “Do not disturb” silences notifications, “Away” turns on by itself.', 'Ein Overlay im Spiel zeigt, wer spricht. „Nicht stören“ schaltet Benachrichtigungen stumm, „Abwesend“ geht automatisch an.'],
    ['Запланируйте созвон на субботу в 20:00 — всем придёт напоминание за 15 минут, видно, кто идёт.', 'Schedule a call for Saturday at 8 pm — everyone gets a reminder 15 minutes before and sees who’s coming.', 'Plane einen Call für Samstag 20 Uhr — alle bekommen 15 Minuten vorher eine Erinnerung und sehen, wer dabei ist.'],
    ['Сообщения и звонки приходят со всех серверов сразу. Поиск людей по нику везде, избранные — всегда сверху.', 'Messages and calls arrive from all servers at once. Find people by nickname everywhere; favorites stay on top.', 'Nachrichten und Anrufe kommen von allen Servern gleichzeitig. Leute per Nickname überall finden, Favoriten bleiben oben.'],
    ['Один аккаунт на всех устройствах: наведите телефон на QR-код в приложении — и вы вошли.', 'One account on all devices: point your phone at the QR code in the app and you’re signed in.', 'Ein Konto auf allen Geräten: Handy auf den QR-Code in der App richten — fertig.'],
    ['Комнаты с паролем, свои должности и модераторы: выгнать, заглушить, закрыть комнату. Голос шифруется, переписка хранится только на вашем сервере. Сервер обновляется сам.', 'Password-protected rooms, custom roles and moderators who can remove, mute or block people from a room. Voice is encrypted, messages are stored only on your server. The server updates itself.', 'Räume mit Passwort, eigene Rollen und Moderation: entfernen, stummschalten, Raum sperren. Audio ist verschlüsselt, Nachrichten liegen nur auf deinem Server. Der Server aktualisiert sich selbst.'],
  ];
  var i = lang === 'en' ? 1 : lang === 'de' ? 2 : 0;
  var map = {};
  R.forEach(function (r) { map[r[0]] = r[i]; });
  // T('Версия ') и т. п. для текста, который страница ставит из скрипта
  var extra = { en: { 'Версия ': 'Version ', '. Бесплатно, с открытым кодом. Обновляется само.': '. Free and open source. Updates itself.', ' МБ': ' MB' }, de: { 'Версия ': 'Version ', '. Бесплатно, с открытым кодом. Обновляется само.': '. Kostenlos und Open Source. Aktualisiert sich selbst.', ' МБ': ' MB' } }[lang] || {};
  window.T = function (s) { return i ? (map[s] || extra[s] || s) : s; };
  if (!i) return;
  document.documentElement.lang = lang;
  function run() {
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var n;
    while ((n = w.nextNode())) {
      if (n.parentNode.closest('code, script, style')) continue;
      var t = n.data.replace(/\s+/g, ' ').trim();
      if (map[t]) n.data = n.data.replace(n.data.trim(), map[t]);
    }
    document.querySelectorAll('[alt]').forEach(function (e) { if (map[e.alt]) e.alt = map[e.alt]; });
    var d = document.querySelector('meta[name=description]'); if (d && map[d.content]) d.content = map[d.content];
    document.title = map[document.title] || document.title;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
