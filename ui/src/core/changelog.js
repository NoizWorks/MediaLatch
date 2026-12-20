// Bundled release summaries. Keep the newest version equal to manifest.version; the UI initially shows the newest entry and pages through history.
export const CHANGELOG = [
  {
    version: '3.2.2',
    localized: true,
    categories: ['new', 'new', 'fix', 'note'],
    notes: {
      en: [
        "Pixiv animations: Save Ugoira as the original ZIP or convert it to a full-resolution GIF.",
        "Refreshed interface: Updated the toolbar popup, download gallery, and settings.",
        "Reduced motion: The MP4/GIF chooser respects your reduced-motion setting.",
        "Store name: MediaLatch is now listed as MediaLatch — Save Images, Videos & GIFs.",
      ],
      ru: [
        "Анимации Pixiv: Сохраняйте Ugoira в исходном ZIP или конвертируйте в GIF в исходном разрешении.",
        "Интерфейс: Обновлены всплывающее окно, галерея загрузок и настройки.",
        "Уменьшение движения: Меню выбора MP4 или GIF учитывает системную настройку уменьшения движения.",
        "Название в магазине: Расширение теперь называется MediaLatch — Save Images, Videos & GIFs.",
      ],
    },
  },
  {
    version: '3.2.1',
    localized: true,
    categories: ['fix', 'fix'],
    notes: {
      en: [
        "Link previews on X (Twitter): The button for copying embed links is back in the post action bar on x-web. It still works with the older layout.",
        "Media overlay on X: The overlay now reads post captions on x-web.",
      ],
      ru: [
        "Превью ссылок в X (Twitter): Кнопка копирования ссылки для встраивания снова доступна на панели действий поста в x-web. На старой версии сайта кнопка по-прежнему работает.",
        "Оверлей медиа в X: Оверлей теперь распознаёт подписи к постам в x-web.",
      ],
    },
  },
  {
    version: '3.2.0',
    localized: true,
    categories: ['new', 'new', 'fix', 'note'],
    notes: {
      en: [
        "Video frames: Save a PNG at the video's original resolution or copy it from the Popup. The default shortcut for saving is Alt+Shift+S.",
        "Quick start: The redesigned welcome screen lets you preview themes and shows where to set up saving.",
        "Frame filenames: Long video titles no longer interfere with saving PNGs to Telegram. The filename retains the frame timestamp and resolution.",
        "Protected video: DRM and cross-origin restrictions can prevent frame capture.",
      ],
      ru: [
        "Кадры видео: Сохраняйте PNG в исходном разрешении видео или копируйте его из всплывающего окна. Сочетание клавиш для сохранения по умолчанию — Alt+Shift+S.",
        "Быстрый старт: На обновлённом экране приветствия можно посмотреть темы и узнать, где настроить сохранение.",
        "Имена файлов кадров: Длинные заголовки видео больше не мешают сохранению PNG в Telegram. В имени остаются время кадра и разрешение.",
        "Защищённое видео: DRM и междоменные ограничения могут блокировать захват кадра.",
      ],
    },
  },
  {
    version: '3.1.3',
    localized: true,
    categories: ['new', 'fix', 'fix', 'fix', 'fix', 'note'],
    notes: {
      en: [
        'Booru drafts: Prepare post adds the original media and source credits to the draft on supported Booru sites.',
        'Posts & Drafts: The editor remembers defaults for new posts and preserves source credits more consistently. Preparing a post recovers from offscreen startup races.',
        'VK queue: Loading has a page limit, and diagnostics retain API error codes.',
        'Video saves: Fixed detection of the selected video on X and Pinterest. Escape closes the copy menu.',
        'Popup and Light theme: Search responds faster. The Light theme has clearer contrast and better layouts at narrow widths.',
        'VK retries: Temporary connection failures can be retried. MediaLatch does not automatically send a post again if VK has yet to confirm it.',
      ],
      ru: [
        'Черновики Booru: На поддерживаемых Booru-сайтах кнопка «Подготовить пост» добавляет в черновик оригинал медиа и сведения об источнике.',
        'Посты и черновики: Редактор запоминает настройки для новых постов и точнее переносит сведения об источнике. Подготовка поста восстанавливается при сбоях запуска фоновой страницы.',
        'Очередь VK: Загрузка ограничена числом страниц. Коды ошибок API сохраняются в диагностике.',
        'Сохранение видео: Исправлено определение выбранного видео на X и Pinterest. Escape закрывает меню копирования.',
        'Всплывающее окно и светлая тема: Поиск реагирует быстрее. Улучшены контраст светлой темы и её компоновка на узких экранах.',
        'Повтор запросов VK: При временном сбое связи запрос можно повторить. Если VK не подтвердил публикацию, MediaLatch не отправляет пост повторно автоматически.',
      ],
    },
  },
  {
    "version": "3.1.2",
    "localized": true,
    "categories": [
      "new",
      "new",
      "new",
      "new",
      "fix",
      "fix",
      "fix",
      "fix",
      "note"
    ],
    "notes": {
      "ru": [
        "Кнопки на медиа: При наведении или клавиатурном фокусе сразу видно, что сделает кнопка. В доке 2×2 действия для ПК и облака стоят рядом с кнопкой подготовки поста. У обеих кнопок пачки общий значок слоёв и счётчик до 99+. Цвет подсказывает назначение, а иконки реагируют на нажатие.",
        "Подключение VK: По умолчанию выбран бессрочный пресет Sferum · No expiry. Доступны vk.com · 24h и My application с PKCE. Если сессия истекла, VK можно переподключить и повторить отправку из редактора. Текст и вложения останутся в черновике.",
        "Загрузки: Все группы сайтов можно свернуть с панели фильтров. В галерее доступны три, четыре и пять колонок. Портретные превью сохраняют кадрирование, у видео видна длительность, а компактные кнопки оставляют больше места для медиа.",
        "Обзор и хранилища: График «Активность и объём» хранится в IndexedDB и остаётся после очистки завершённых загрузок. В шапке обзора есть отдельная очистка статистики. Статус «Запись отключена» не сдвигает макет. Добавлены фильтр Booru и статистика Pinterest. В хранилищах локальные данные и резервные копии находятся под инструкцией по настройке.",
        "Sankaku Complex: Восстановлено сохранение оригинальных изображений и MP4 на chan, www и sankaku.app. При навигации в приложении кнопки следуют за выбранным постом, запросы отправляют нужный Referer, а док помещается на карточках шириной 85–120 px.",
        "Лимиты и вложения: При смене VK на Telegram редактор проверяет лимит в 4096 символов до публикации. Счётчик показывает, сколько вложений из десяти добавлено. В списке «Из сохранённых» виден формат, а длинные имена остаются внутри панели.",
        "Всплывающее окно и уведомления: Переходы в окне требуют меньше работы от браузера, а сведения о месте на Drive помещаются в одну строку. Уведомления на сайтах анимируются с первого показа. Раскрывающиеся панели учитывают настройку движения.",
        "Доступность и ошибки: Кнопки справки работают одинаково, у диалогов есть полные доступные имена. Ошибка появляется один раз рядом с действием, которое её вызвало.",
        "Замер Popup: При замедлении CPU в 4 раза p95 интервала между кадрами нативного окна 424×540 в покое составил 6,2 мс. Обновление плотных очередей и переключение источника могут занимать больше времени."
      ],
      "en": [
        "Inline media controls: Hover or focus a button to see what it does. On albums, the 2×2 dock groups PC and cloud actions next to Prepare post. Both batch buttons use a layers icon and a counter up to 99+. Hover colors distinguish their destinations, and the icons respond to presses.",
        "VK connection: Sferum · No expiry is the default preset. Use vk.com · 24h or My application with PKCE as alternatives. If the session expires, Reconnect VK & retry is available in the composer and keeps the draft text and attachments.",
        "Downloads: Collapse all site groups from the filter bar and choose 3, 4 or 5 columns in Gallery. Portrait previews keep their framing, videos show duration, and lightweight action buttons leave the media in focus.",
        "Overview and Storage: Activity & Volume stays in IndexedDB when you clear finished downloads. Overview has a separate Clear statistics action and a Recording is off status that keeps the layout steady. Statistics cover Pinterest and can be filtered by Booru. In Storage, local data and backups sit beneath Setup guide.",
        "Sankaku Complex: Restored original image and MP4 saves across chan, www and sankaku.app. Site navigation keeps the selected post in view, requests send the required Referer, and the dock adapts to thumbnails 85–120 px wide.",
        "Post limits and attachments: Switching from VK to Telegram checks the 4,096-character limit before publishing. The editor shows the attachment count out of 10. The From saved list uses format badges and keeps long filenames inside the panel.",
        "Popup and notifications: Reduced work during popup transitions and kept Drive space on one line. In-page notifications animate from their first appearance. Details panels use lighter motion and respect the motion preference.",
        "Keyboard access and errors: Help buttons share the same interaction and each dialog has a full accessible name. Each error appears once, next to the action that caused it.",
        "Popup measurement: In a 4× CPU slowdown test, the native 424×540 popup had a frame-interval p95 of 6.2 ms at idle. It can take longer to update dense queues or switch sources."
      ]
    }
  },
  {
    "version": "3.1.1",
    "categories": ["new", "fix", "fix", "fix"],
    "notes": {
      "ru": [
        "«Найти оригинал» доступно рядом с изображением на поддерживаемых сайтах и в контекстном меню. Сервис поиска получает уменьшенное превью после выбора.",
        "Кнопки MediaLatch на X скрываются при движении карусели и возвращаются у нужного кадра после остановки, в том числе в публикациях с 20 медиа. На Reddit выровнена кнопка копирования ссылок.",
        "Всплывающее окно открывается быстрее. Копирование ссылки подтверждается коротким уведомлением, а кнопки в окне поиска оригинала сохраняют положение при открытии.",
        "Улучшена видимость клавиатурного фокуса. Переключение разделов стрелками происходит сразу, а превью сохраняет пропорции при переходе между фотографиями. Настройка уменьшения движения учитывается."
      ],
      "en": [
        "Find original is available next to images on supported sites and in the context menu. The selected search provider receives a small preview.",
        "MediaLatch buttons on X hide while the carousel moves and return on the correct slide when it stops, including in posts with 20 media items. The copy-link button on Reddit stays aligned.",
        "The popup loads faster. Copying a link shows a brief notification, and the Find original buttons stay in place as the dialog opens.",
        "Keyboard focus is easier to see. Arrow keys switch sections immediately, and previews keep their proportions when you move between photos. MediaLatch respects reduced motion."
      ]
    }
  },
  {
    "version": "3.1.0",
    "categories": ["new", "new", "new", "new", "new", "new", "new", "fix", "fix", "note"],
    "notes": {
      "ru": [
        "Готовьте посты для Telegram-каналов и сообществ VK в разделе «Публикации и черновики». Черновики хранятся локально. Перед публикацией можно изменить текст, порядок вложений и подпись автора, а затем посмотреть превью.",
        "В Telegram можно подключить бота или войти в свой аккаунт по QR-коду. Выбирайте канал во всплывающем окне и отправляйте файлы как медиа или документы.",
        "В «Загрузках» можно выбрать сразу несколько записей, скопировать ссылки на посты или удалить записи из истории. Из 1–10 завершённых загрузок с доступными оригиналами можно собрать один черновик для Telegram.",
        "Добавлено сохранение в MEGA с отдельными правилами папок и имён. В меню «Облако» сразу виден последний известный остаток места в Google Drive и на Яндекс Диске.",
        "На Pinterest появились кнопки сохранения изображений и поддерживаемых видео. Если исходник в MP4, в настройках можно включить выбор между оригиналом и конвертацией в GIF.",
        "В «Загрузках» можно найти похожие изображения в своей истории или отправить уменьшенное превью на поиск источника в SauceNAO либо IQDB.",
        "Обновлено оформление тем Obsidian и Sakura, навигация и раздел «О проекте». Интерфейс доступен на семи языках.",
        "Галерея группирует карточки по сайтам, а кнопки под превью оставляют кнопку воспроизведения и метки видимыми. При ошибке можно повторить загрузку или открыть пост. В «Обзоре» имена файлов показываются без служебного префикса даты.",
        "Кнопки Pinterest сохраняют положение при прокрутке и появляются на поздно загруженных превью. При сохранении фото Reddit MediaLatch сначала проверяет оригинал и сохраняет подтверждённую ссылку на пост.",
        "Карточка поддержки может появиться после семи дней использования. Её можно отложить или отключить. Дни использования считаются в браузере."
      ],
      "en": [
        "Prepare posts for Telegram channels and VK communities in Posts & Drafts. Drafts stay on this device. Edit the text, attachment order and author credit, then preview the post before publishing.",
        "Connect a Telegram bot or sign in to your account with a QR code. Choose a channel from the popup and send files as media or documents.",
        "Select multiple items in Downloads to copy their post links or remove them from history. Combine 1–10 completed saves with available originals into one Telegram draft.",
        "Save to MEGA with separate folder and filename rules. The Cloud menu shows the last known free space in Google Drive and Yandex Disk as soon as it opens.",
        "Save images and supported videos on Pinterest. For MP4 sources, you can enable a choice between saving the original and converting it to GIF.",
        "Find similar images in your Downloads history or send a small preview to SauceNAO or IQDB to look up the source.",
        "Obsidian, Sakura, navigation and the About page have been updated. The interface is available in seven languages.",
        "Gallery can group cards by site. Actions sit below the preview, leaving Play and badges visible. Retry failed downloads or open the source post from the card. Overview displays filenames without the generated date prefix.",
        "Pinterest buttons stay in place while scrolling and appear on previews that load late. When saving Reddit images, MediaLatch checks the original first and keeps the verified post link.",
        "A support card may appear after seven days of use. You can dismiss it or turn it off. Usage days are counted in your browser."
      ]
    }
  },
  {
    "version": "3.0.7",
    "categories": ["new", "new", "new", "new", "fix", "fix", "fix", "fix", "fix", "note"],
    "notes": {
      "ru": [
        "Хранилища: сохраняйте на этот компьютер, в Google Drive или на Яндекс Диск. Подключение через OAuth или проверенный токен доступа; загрузка идёт прямо из браузера. Недоступное облако не заменяется сохранением на компьютер.",
        "У каждого хранилища отдельные подпапка, структура и правила имён. «Универсальная настройка» заполняет все три профиля, сохраняя выбранные подпапки. Обычная inline-кнопка сохраняет локально; облачные действия для выбранного файла или всей галереи видны при выборе облака.",
        "Место в облаке показано под левой навигацией во всех разделах: остаток, общий объём и обновление. Данные запрашиваются у подключённого сервиса; дополнительные права на сведения Яндекс Диска и email запрашиваются отдельно.",
        "Имена файлов: выберите, к каким сервисам они применяются (все, часть, Booru одной группой или другие сайты), и источник даты — начало скачивания или публикация (если известна). «Универсальная настройка» одним нажатием заполняет форму: папки сайт / автор / тип, папки авторов, имена дата + время + сайт + автор для всех сервисов с датой начала скачивания. Сохранение остаётся явным; существующие файлы не переименовываются.",
        "Ускорены поиск по имени, автору и сайту, подготовка и группировка больших списков загрузок. Порядок файлов, фильтры и счётчики сохранены.",
        "Убраны повторные подключения общих библиотек на поддерживаемых сайтах. Повторное внедрение сохраняет каталог переводов и работу уже показанных подписей.",
        "Веб-страницам доступен только вход во встроенный просмотрщик; его JavaScript и CSS остаются приватными ресурсами расширения. Проверки токена, вкладки и документа сохранены.",
        "Папка и правила имён фиксируются при начале сохранения. Проверка владельца миниатюры больше не строит весь список истории; проверки доступа и восстановления сохранены.",
        "Обновлены переходы и состояния кнопок с учётом уменьшения движения. Иконки настроек, паузы и корзины в popup остаются неподвижными.",
        "Для облачного входа добавлено разрешение identity; новых доступов к сайтам и зависимостей нет. Токены не экспортируются. Вход из магазина и квоты требуют проверки на реальных аккаунтах; работа Embed зависит от сторонних сервисов."
      ],
      "en": [
        "Storage: save to this PC, Google Drive or Yandex Disk. Connect with OAuth or a validated access token; uploads go straight from the browser. An unavailable cloud never falls back to a PC save.",
        "Each destination has its own subfolder, layout and filename rules. Universal setup fills all three profiles while preserving their subfolders. Ordinary inline Download stays local; selected-file and gallery cloud actions appear when a cloud is selected.",
        "Cloud space appears below the left navigation in every section: free space, total capacity and refresh. Figures come from the connected provider; optional Yandex Disk information and email permissions are requested separately.",
        "File names: choose which services they apply to (all, some, Booru as one group, or other sites) and the date source: download start or publication (when known). “Universal setup” fills the form in one click: site / author / type folders, author folders, and date + time + site + author names for all services dated by download start. Saving stays explicit; existing files are not renamed.",
        "Speed up filename, author and site searches, list preparation and grouping for large download histories. Preserve file order, filters and counters.",
        "Remove repeated shared-library registrations on supported sites. Reinjection preserves the translation catalogue and existing live labels.",
        "Expose only the embedded viewer entry to websites; its JavaScript and CSS remain private extension resources. Preserve token, tab and document checks.",
        "Capture the folder and naming policy when a save starts. Thumbnail ownership checks no longer construct the full history; access and recovery checks remain intact.",
        "Refine transitions and button states while respecting reduced motion. Keep Settings, Pause and Trash icons stationary in the popup.",
        "Add the identity permission for cloud sign-in; no new host permissions or dependencies. Tokens are never exported. Store sign-in and quota handling still need real-account acceptance; Embed playback depends on third-party services."
      ]
    }
  },
  {
    "version": "3.0.6",
    "categories": [
      "fix",
      "fix",
      "fix",
      "fix",
      "fix",
      "fix",
      "fix",
      "note"
    ],
    "notes": {
      "ru": [
        "Recent Downloads растёт по числу видимых файлов до нижнего края левой колонки статистики, затем прокручивается внутри. При сворачивании групп высота уменьшается без пустого хвоста. Устранён цикл пересчёта размеров при изменении списка.",
        "Исправлены панели Instagram Reels, Copy/Save в модальном плеере профиля TikTok, кнопка Tumblr и её привязка к исходному посту, а также наведение на Copy в Twitch clips.",
        "e-shuushuu распознаёт вариант /large/ и восстанавливает поиск оригинала при недоступном API. Для фото VK сохраняется подтверждённая ссылка исходного поста.",
        "Отклонённый inline-запрос теперь явно сообщает об отказе без ложного перехода в загрузки. Проверки выбранного поста, кадра и источника сохранены.",
        "Повтор неопределённого результата сохранения проверяет уже записанный файл через тот же барьер подтверждения, не обходя отказ и не перезаписывая файл.",
        "Обычная лента Instagram пропускает ненужный поиск панели Reels; скрытые загрузки останавливают таймер устаревшей скорости, а добавление превью не переписывает неизменившиеся записи.",
        "Узкая навигация показывает выбранный раздел; панель сохранения настроек не закрывает редактируемое поле. Уточнены уменьшение движения и читаемость журнала.",
        "Новых разрешений и runtime-зависимостей нет. Воспроизведение Embed зависит от внешних сервисов; автоматические проверки не заменяют проверку всех живых сайтов и системных папок."
      ],
      "en": [
        "Recent Downloads grows with visible files up to the bottom of the left statistics column, then scrolls internally. Collapsing groups shrinks the panel without a blank tail. Prevent resize-observer loops when the list changes.",
        "Fix Instagram Reels action rails, the TikTok profile-modal Copy/Save pair, Tumblr share controls and source-post ownership, and hover access to Twitch clips Copy.",
        "Recognize e-shuushuu /large/ renditions and recover original lookup when its API is unavailable. Preserve the proven source-post link for VK photos.",
        "Explicitly acknowledge refused inline requests without a false Downloads admission. Selected post, frame and source checks remain authoritative.",
        "Retrying an uncertain save checks the existing file through the same confirmation barrier without bypassing a refusal or overwriting the file.",
        "Skip irrelevant Reel-rail searches in the ordinary Instagram feed, stop stale-speed timers for hidden downloads, and avoid rewriting unchanged preview rows on insertion.",
        "Reveal the selected section in narrow navigation and keep the settings save bar clear of the edited field. Refine reduced motion and journal readability.",
        "No new permissions or runtime dependencies. Embed playback depends on external services; automated checks do not establish every live site or external folder grant."
      ]
    }
  },
  {
    "version": "3.0.5",
    "categories": [
      "new",
      "fix",
      "fix",
      "fix",
      "fix",
      "fix",
      "note"
    ],
    "notes": {
      "ru": [
        "Добавлены выразительные переходы кнопок, вкладок, меню и popup: световой акцент основных действий, плавный индикатор раздела и появление панелей. Переключатели плавно раскрывают галочку при наведении; уменьшение движения учитывается.",
        "Сохранение получило единый пример полного пути, раздельный выбор папки и подпапки, прямоугольные уровни с номерами, компактную сетку платформ и прямые действия переноса настроек. Левая навигация и объём сохранённого под меню сохранены.",
        "Исправлено копирование первого YouTube Shorts при прямом открытии: рекомендации не подменяют выбранный ролик, конфликтующие идентификаторы по-прежнему отклоняются.",
        "Уменьшены повторные обходы разметки TikTok и Instagram; сохранены восстановление кнопок, очистка переиспользованных карточек и защита полноэкранного режима.",
        "Copy в Instagram отличает панель поста от сердца комментария; имена видео TikTok используют подтверждённый идентификатор выбранного ролика без изменения URL загрузки.",
        "Gelbooru-семейство распознаёт обычную ссылку Original, сохраняя проверки домена, пути и хеша.",
        "Внутренний код восстановления и тестов упорядочен без изменения контрактов загрузки. Новых разрешений и runtime-зависимостей нет; воспроизведение Embed зависит от сторонних сервисов."
      ],
      "en": [
        "Add expressive button, tab, menu and popup transitions: primary-action light sweep, gliding section indicator and panel arrivals. Choices smoothly reveal a check on hover; reduced motion is respected.",
        "Give Saving one full-path example, split destination/subfolder controls, indexed rectangular tokens, a compact platform grid and direct settings-transfer actions. Keep left navigation and saved volume below the menu.",
        "Fix Copy for the first directly opened YouTube Short: related-video links cannot replace its owner, and conflicting IDs still fail closed.",
        "Reduce repeated TikTok and Instagram DOM scans while preserving control recovery, recycled-card cleanup and fullscreen guards.",
        "Instagram Copy distinguishes post actions from comment hearts; TikTok video filenames use the verified selected-item ID without rewriting transfer URLs.",
        "Recognize plain Original links in the Gelbooru family while preserving domain, path and hash checks.",
        "Organize internal recovery code and tests without changing download contracts. No new permissions or runtime dependencies; Embed playback still depends on third-party services."
      ]
    }
  },
  {
    "version": "3.0.4",
    "categories": [
      "new",
      "new",
      "new",
      "fix",
      "fix",
      "fix",
      "fix",
      "note"
    ],
    "notes": {
      "ru": [
        "Добавлена красная тема. Все темы получили подсветку карточек, короткие переходы и фоновую ленту; уменьшение анимации и скрытая вкладка учитываются.",
        "Превью ссылок: Reddit, Pixiv, Bluesky, Threads, Twitch, Tumblr и Bilibili собраны в компактных группах. Вставленную ссылку можно преобразовать и скопировать без запроса страницы.",
        "Кнопки копирования на этих площадках используют выбранный сервис превью. В Bluesky, Threads и ленте Tumblr они находятся в панели своего поста, в Pixiv — рядом со скачиванием.",
        "Исправлены привязка к посту и работа клавиатуры. Bilibili распознаёт локализованные адреса и отличает текущий ролик от рекомендаций; Pixiv сохраняет положение кнопок при прокрутке.",
        "Inline-кнопки копирования и скачивания скрываются в полноэкранном режиме. Уже запущенная загрузка продолжается.",
        "Выбранные переключатели стали заметнее; исчезло мигание лишних галочек при смене раздела. Раскрывающиеся пояснения, меню тем и панели настроек выровнены.",
        "Кнопки VK не перекрывают счётчик галереи. Ошибки и подробности загрузок стали компактнее; лишние постоянные кнопки сохранения настроек убраны.",
        "Новых разрешений и зависимостей нет. Воспроизведение Embed зависит от внешнего сервиса и мессенджера; стабильная работа каждого зеркала не гарантируется."
      ],
      "en": [
        "Add a Red theme. All themes gain surface highlights, short transitions and a background ribbon, respecting reduced motion and hidden tabs.",
        "Link previews groups Reddit, Pixiv, Bluesky, Threads, Twitch, Tumblr and Bilibili compactly. Convert and copy a pasted link locally without fetching the page.",
        "On-site Copy controls use the selected preview service. Bluesky, Threads and the Tumblr feed place Copy in the owning post actions; Pixiv places it beside Download.",
        "Fix post ownership and keyboard traversal. Bilibili accepts localized paths and separates the current video from recommendations; Pixiv keeps controls aligned during scrolling.",
        "Inline copy and download controls hide in fullscreen. Downloads already admitted continue.",
        "Make selected toggles clearer and remove unchecked checkmark flashes on section changes. Align disclosure headers, theme menus and settings panels.",
        "Keep VK controls clear of gallery counters. Compact download errors/details and remove redundant persistent Save settings buttons.",
        "No new permissions or dependencies. Embed playback depends on the external service and messenger; availability of every mirror is not guaranteed."
      ]
    }
  },
  {
    version: "3.0.3",
    categories: ["new", "new", "new", "new", "fix", "fix", "fix", "fix", "fix", "fix", "note"],
    notes: {
      ru: [
        "Добавлены отдельные названия папок по типу медиа. По умолчанию используются Image, Videos и GIF; собственные имена, пути принятых заданий и сохранённые файлы остаются прежними.",
        "Конструктор папок сочетает простые переключатели и расширенный интерактивный путь; оба вида сохраняют один черновик. Имена и шаблон собраны в одной панели. Popup снова компактный; журнал получил широкий поиск, а история версий — отдельный выбор и категории «Все / Новое / Исправления».",
        "Уведомления: выберите 2, 4 или 8 секунд либо показ до закрытия. Локальная тестовая карточка использует тот же вывод, выбранный угол и тему, не создавая загрузок или статистики.",
        "У сохранённых файлов браузера есть показ в папке по проверенному идентификатору. Для файлов в выбранной папке значок поясняет ограничение API; импортированные записи не получают доступ к файловой системе.",
        "Для неопределённого результата сохранения доступна проверка уже записанного файла. Подтверждение исправляет историю и статистику без повторной загрузки или перезаписи.",
        "Незавершённые записи статистики восстанавливаются после перезапуска браузера через компактную приватную очередь, без удвоения счётчиков. Очистка и отключение записи сохраняют свои границы.",
        "Reddit: явная метка GIF выбранного плеера учитывается кнопкой и ПКМ при источнике MP4. Сохраняются ограничения длительности и размера; обычные видео не конвертируются.",
        "Повторное внедрение X, TikTok и YouTube не добавляет наблюдатели и обработчики. В Instagram сокращены повторные обходы уже найденных панелей действий.",
        "Копирование ссылок различает подтверждённый успех, отказ и неподтверждённый результат.",
        "В узком окне переключатели темы и языка получили отдельную строку и не перекрывают название расширения.",
        "Новых разрешений и зависимостей нет. Уже сохранённые файлы не перемещаются; проверка доступа к реальной папке Windows и отдельных живых страниц остаётся отдельной приёмкой."
      ],
      en: [
        "Add independent media-type folder labels. Defaults are Image, Videos and GIF; custom names, admitted job paths and saved files remain unchanged.",
        "Folder settings combine simple controls with an advanced interactive path, sharing one draft and one names/template panel. The popup is compact again; the journal has a wide search field, and release history has a separate version selector and All/New/Fixes categories.",
        "Notifications: choose 2, 4 or 8 seconds, or keep the card until dismissed. A local test uses the same renderer, corner and theme without creating downloads or statistics.",
        "Saved browser downloads offer Show file in folder using a verified native ID. A chosen-directory icon explains the API limitation; imported metadata never receives filesystem authority.",
        "Check an already written file when the export outcome is uncertain. Confirmed proof corrects history and statistics without another download or overwrite.",
        "Recover pending statistics after a browser restart through a compact private queue without double counting. Clear and recording opt-out boundaries remain authoritative.",
        "Reddit: honor the selected player's explicit GIF marker through inline and context-menu saving when its source is MP4. Duration/size limits still apply; ordinary videos stay video.",
        "Reinjecting X, TikTok and YouTube no longer adds observers or listeners. Instagram avoids repeated traversal of already reconciled action rails.",
        "Link copying distinguishes confirmed success, refusal and an unconfirmed result.",
        "Theme and language controls take a separate row in narrow windows instead of covering the extension name.",
        "No new permissions or dependencies. Existing files are not moved; real Windows folder access and individual live-page checks remain separate acceptance."
      ]
    }
  },
  {
    version: "3.0.2",
    categories: ["new", "new", "fix", "fix", "fix", "fix", "fix", "note"],
    notes: {
      ru: [
        "Добавлены отдельные JSON-копии статистики и завершённой истории. Восстановление истории добавляет только метаданные и не запускает загрузки.",
        "Увеличены лимиты локальных превью и миниатюр. Завершённая история отображается порциями; поиск работает по всему сохранённому списку.",
        "Усилена привязка inline-кнопок к выбранному посту и его панели. Исправлен Copy на страницах Instagram с фотографиями и клавиатурный фокус X/Instagram.",
        "Исправлено определение автора VK и карточки RedGIFs. Inline-сохранение показывает обработку, ошибки связи и необходимость перезагрузить устаревшую страницу.",
        "Составные имена файлов альбома получают индексы _001, _002 и далее в порядке поста. Исторические записи Scatbooru сохранены без активного распознавания домена.",
        "Импорт истории отклоняет нестроковые идентификаторы, чтобы повреждённый JSON не создавал дубликаты и неудаляемые записи.",
        "Пересборка 3.0.2: исправлена проверка обновлений. Пауза GitHub сохраняется между вкладками и перезагрузками, повторные запросы ждут указанного времени; обычный HTTP 403 не считается лимитом без подтверждения.",
        "Новых разрешений и зависимостей расширения нет. Живая проверка отдельных сценариев Reddit/RedGIFs и браузерных разрешений остаётся отдельной приёмкой."
      ],
      en: [
        "Add separate JSON copies of statistics and finished download history. History restore adds metadata only and never starts downloads.",
        "Increase local preview and thumbnail limits. Finished history is shown in windows; search covers the whole retained list.",
        "Strengthen inline binding to the selected post and its action bar. Fix Copy on Instagram photo pages and keyboard focus on X/Instagram.",
        "Correct VK account and RedGIFs card attribution. Inline saving shows processing, transport errors and when a stale page needs reloading.",
        "Composed album filenames keep post order with _001, _002 and further indexes. Preserve Scatbooru history without active domain recognition.",
        "Reject non-string history identifiers so malformed JSON cannot create duplicate or unremovable records.",
        "3.0.2 rebuild: fix update checks. Preserve GitHub cooldowns across tabs and reloads, wait before retries, and distinguish ordinary HTTP 403 from confirmed rate limits.",
        "No new extension permissions or dependencies. Live Reddit/RedGIFs scenarios and browser permission recovery remain separate acceptance checks."
      ]
    }
  },
  {
    version: "3.0.1",
    categories: ["new", "fix", "fix", "fix", "fix", "note"],
    notes: {
      ru: [
        "Структура папок настраивается компактным выбором уровней в нужном порядке или своим шаблоном. Для сайтов Booru добавлена общая настройка имени папки.",
        "Сохранённая папка различает ожидание разрешения, отказ и потерянный доступ. Доступ можно восстановить отдельной кнопкой; отмена смены папки заново проверяет сохранённый выбор.",
        "Составные имена файлов больше не получают исходный CDN-хвост. Для поддерживаемых Danbooru/Moebooru используются проверенные дата поста и загрузивший аккаунт; неизвестные поля пропускаются.",
        "Исправлена обработка изображений RedGIFs и поздних ответов закрытой вкладки. Убрана красная полоса ошибки, сохранены текст и статус загрузки.",
        "Уплотнены настройки подпапок, исправлены скругления popup и ширина русских меток в журнале отладки.",
        "Действия открытия папок и вспомогательная системная программа удалены. Сохранение в выбранную папку и локальное превью файлов остаются доступны."
      ],
      en: [
        "Choose folder levels in order with compact controls, or edit a custom template. Booru sites share one folder-name setting.",
        "Saved folders distinguish a permission prompt, denial and unavailable access. Restore access explicitly; discarding a destination change checks the saved folder again.",
        "Metadata-based filenames omit the original CDN basename. Supported Danbooru/Moebooru posts use a verified publication date and uploader account; unknown fields are skipped.",
        "Fix RedGIFs image handling and late replies from closed tabs. Remove the red error stripe while keeping download errors and status visible.",
        "Compact folder settings, correct popup corners and give Russian debug-level labels enough column width.",
        "Remove file-manager reveal actions and the system companion. Saving to a chosen folder and local file previews remain available."
      ]
    }
  },
  {
    version: "3.0.0",
    categories: ["core", "note", "note"],
    notes: {
      ru: [
        "Лицензии сторонних компонентов и ранее предоставленные права по GPL сохранились.",
        "Для распространения подготовлена упаковка в CRX. Файл CRX не скрывает код; установка вне Chrome Web Store зависит от браузера и его правил.",
        "Сохранены просмотрщик изображений/GIF/MP4, карусель, настройки имён, фильтры типов файлов и история изменений. Новых разрешений и изменений формата локальных данных нет."
      ],
      en: [
        "Third-party licenses and earlier GPL grants remained in effect.",
        "The release is prepared for CRX packaging. A CRX does not conceal code; installation outside the Chrome Web Store depends on the browser and its policies.",
        "Retains the image/GIF/MP4 viewer, carousel, filename settings, file-type filters and release history. No new permissions or local-data format changes."
      ]
    }
  },
  {
    version: "2.6.5",
    categories: ["new", "new", "fix", "fix", "core", "new", "note"],
    notes: {
      ru: [
        "Превью изображений, GIF и MP4 открывается в интерфейсе MediaLatch: плеер, зум, перемещение и плавная карусель с кнопками, клавиатурой и свайпом. На недоступных системных вкладках используется менеджер загрузок.",
        "Имена новых файлов могут включать сайт, аккаунт и дату/время публикации в UTC. Исходное имя сохраняется; при неизвестной дате она не добавляется. Совпадающие имена получают суффикс без перезаписи.",
        "Убрано вращение шестерёнки. Исправлены прерывания появления/скрытия inline-кнопок и оверлеев; reduced motion действует и на кнопки сайтов. Готовые миниатюры и предпросмотр импорта появляются плавно.",
        "Повтор загрузки ждёт завершения предыдущей попытки. После перезапуска очищаются завершённые индикаторы загрузки, а восстановленный экспорт сохраняет доступ к своему превью.",
        "Выбор медиа привязан к исходному документу и жесту; соседние картинки в одной карточке не подменяют выбранный оригинал. Обновлены статистика, ссылки аккаунтов и восстановление локального состояния.",
        "История изменений листается по версиям офлайн на русском и английском. Счётчик рядом с «Загрузками» стал крупнее и контрастнее во всех темах.",
        "Новых разрешений нет. Старые или вытесненные оригиналы можно выбрать с диска вручную. Переименование уже скачанных файлов, YouTube-загрузки, DRM и универсальные HLS/DASH не добавлены."
      ],
      en: [
        "View images, GIFs and MP4 inside MediaLatch with playback controls, zoom, pan and a smooth carousel with buttons, keyboard and swipe. Restricted browser pages fall back to Download Manager.",
        "New filenames can include the site, posting account and UTC publication date/time. The original name stays; unknown dates are omitted. Name collisions receive a suffix without overwriting files.",
        "Remove the rotating Settings gear. Fix interrupted inline/overlay entrances and exits, and honor reduced motion in site controls. Decoded thumbnails and validated import previews appear smoothly.",
        "Retry waits for the previous attempt to finish. Worker restarts clear completed download indicators; reconciled exports retain their preview identity.",
        "Media discovery stays bound to the admitting document and gesture. Sibling images cannot lend their original to the selection. Includes statistics layout, account links and local-state recovery improvements.",
        "Browse bundled release history offline in English and Russian. The Downloads navigation count is larger and has stronger contrast in every theme.",
        "No new permissions. Older or evicted originals can be chosen from disk. Renaming existing files, YouTube downloads, DRM and universal HLS/DASH are not added."
      ]
    }
  },
  {
    "version": "2.6.4",
    "categories": [
      "fix",
      "fix",
      "new",
      "note"
    ],
    "notes": {
      "en": [
        "Pixiv saves keep the selected artwork page. Missing, mismatched or foreign API entries no longer substitute the first page; valid signed original links stay unchanged.",
        "Original-image discovery accepts bounded linked metadata and exact signed links, while rejecting oversized graphs and conflicting page identities that could select another image.",
        "Includes the refreshed download popup, local thumbnails, compact notices, source-post sharing and reviewed download recovery work.",
        "Local preview for manual installation. No new permissions or dependencies. YouTube downloads, live streams and general HLS/DASH remain unsupported."
      ],
      "ru": [
        "Pixiv сохраняет выбранную страницу иллюстрации. Отсутствующий, несовпадающий или чужой ответ API больше не подменяет её первой страницей; подписанная ссылка на оригинал сохраняется целиком.",
        "Поиск оригиналов использует связанные метаданные и точные подписанные ссылки. Слишком большие графы и противоречивые сведения о странице отклоняются, чтобы не выбрать другое изображение.",
        "Включены обновлённый popup загрузок, локальные миниатюры, компактные уведомления, ссылки на исходные посты и проверенные исправления восстановления загрузок.",
        "Локальное превью для ручной установки. Новых разрешений и зависимостей нет. Скачивание YouTube, прямых эфиров и универсальная загрузка HLS/DASH не поддерживаются."
      ]
    }
  },
  {
    "version": "2.6.3",
    "categories": [
      "new",
      "new",
      "fix",
      "core",
      "note"
    ],
    "notes": {
      "en": [
        "Refresh the popup and all settings screens with bundled service icons, clearer author-folder toggles and one Save action that is enabled only for changed settings.",
        "Show optional local thumbnails for newly saved supported images, GIFs and videos. The original source page can also show a tiny cached preview in its compact notice; unavailable previews retain a file-type icon without fetching the media again.",
        "Show single downloads directly under their site, expand the newest post batch and remove the duplicate line at rounded batch corners. Add a separate GIF statistic and keep technical evidence inside Details.",
        "Copy preview links from regular YouTube videos as well as Shorts. Videos default to yfxtube.com and Shorts to koutube.com, with separate saved choices in Link previews; YouTube downloading is not added.",
        "Local preview for manual installation. Existing VK and other provider behavior is retained. Broader signed-in site layouts, messenger previews, clip audio and complete large-file playback still need separate acceptance."
      ],
      "ru": [
        "Обновлены popup и все страницы настроек: иконки сервисов включены в расширение, состояние папок авторов стало понятнее, кнопка сохранения активна только при изменённых настройках.",
        "Новые сохранённые изображения, GIF и видео поддерживаемых форматов могут показывать локальные миниатюры. Компактное уведомление на исходной странице также может показать маленькую копию из кэша; если её нет, остаётся значок типа файла, без повторного скачивания медиа.",
        "Одиночные загрузки видны сразу под сайтом, последний пакет поста раскрывается автоматически; лишняя полоса у закруглений пакета убрана. Для GIF добавлен отдельный счётчик, технические данные перенесены в «Подробности».",
        "Ссылки для превью копируются с обычных видео YouTube и Shorts. По умолчанию видео используют yfxtube.com, Shorts — koutube.com; выбор хранится отдельно в «Превью ссылок». Скачивание YouTube не добавлено.",
        "Локальное превью для ручной установки. Существующая работа VK и других сервисов сохранена. Другие варианты страниц с авторизацией, превью мессенджеров, звук клипов и воспроизведение целых больших файлов требуют отдельных проверок."
      ]
    }
  },
  {
    "version": "2.6.2",
    "categories": ["new", "fix", "fix", "core", "note"],
    "notes": {
      "en": [
        "Save videos from supported vkvideo.ru preview cards and the opened player, plus VK clips through VK’s own Download action. Copy/Download controls on cards and clips sit in the upper-left corner.",
        "Fix VK photo transfers that could fail after one byte because a Range probe left a partial HTTP-cache entry. Real rate limits and file validation remain enforced.",
        "Show remaining download time in hours, minutes and seconds. An approximate storage estimate no longer rejects a save; real storage-write failures still report an error.",
        "Harden queue cleanup, folder receipts, portable filenames, feedback retries and offscreen recovery. Saving settings writes only edited fields and preserves newer notification choices.",
        "The user reported working preview downloads and a saved clip. Wider layouts, completed large-video playback, clip audio and physical full-disk recovery still need separate checks. VK can take tens of seconds to prepare a clip; live video and general HLS/DASH remain unsupported."
      ],
      "ru": [
        "Скачивайте видео с поддерживаемых карточек-превью vkvideo.ru и открытого плеера, а также клипы через собственное действие VK «Скачать». Кнопки копирования и скачивания карточек и клипов находятся слева вверху.",
        "Исправлены загрузки фото VK, которые обрывались после одного байта из-за частичной записи Range-проверки в HTTP-кэше. Настоящие ограничения запросов и проверки файлов сохранены.",
        "Оставшееся время показывается в часах, минутах и секундах. Приблизительная оценка места больше не отклоняет сохранение; реальные ошибки записи по-прежнему показываются.",
        "Исправлены очистка очереди, записи о выбранной папке, переносимость имён, повторы записи состояния и восстановление offscreen. Настройки записывают только изменённые поля и сохраняют новый выбор уведомлений.",
        "Пользователь подтвердил скачивание из превью и сохранённый клип. Другие варианты страниц, воспроизведение целого большого видео, звук клипов и восстановление при полном диске требуют отдельных проверок. VK может готовить клип десятки секунд; эфиры и универсальные HLS/DASH не поддерживаются."
      ]
    }
  },
  {
    "version": "2.6.1",
    "notes": {
      "en": [
        "Save selected videos on ordinary vkvideo.ru video pages through the browser menu. This experimental path uses the video’s declared MP4 file; inline buttons are not added there.",
        "After a background-worker restart, already accepted file exports can finish even when the download queue is paused or the source is waiting after an error. The source is not downloaded again.",
        "Updates shows only the latest release notes, bundled in English and Russian and readable offline. Version arrows and the page counter are removed.",
        "Remove hover backgrounds from settings navigation and changelog rows. The original download popup is retained.",
        "VK clips, live video and general HLS/DASH downloads remain unsupported. Wider VK Video layouts still need testing."
      ],
      "ru": [
        "Видео с обычных страниц vkvideo.ru можно скачать через меню браузера. Экспериментальная поддержка использует объявленный самим видео MP4-файл; inline-кнопки на этом сайте не добавлены.",
        "После перезапуска фонового процесса уже принятые операции сохранения могут завершиться даже при паузе очереди или ожидании после ошибки источника. Повторного скачивания с сайта нет.",
        "В «Обновлениях» показаны только изменения последнего релиза на русском и английском. Они доступны без интернета; стрелки версий и счётчик страниц убраны.",
        "Убрана заливка при наведении на разделы настроек и строки changelog. Исходное всплывающее меню загрузок сохранено.",
        "Клипы VK, прямые эфиры и универсальная загрузка HLS/DASH не поддерживаются. Другие варианты плеера VK Video ещё требуют проверки."
      ]
    }
  },
  {
    "version": "2.6.0",
    "notes": {
      "en": [
        "Save selected VK feed/post videos on vk.ru/vk.com through inline controls or the browser menu before and after Play.",
        "Fix source-check errors during bulk VK photo saves. Scrolling keeps the selected set of files.",
        "Improve selection of larger image variants and save selected media inside closed web components.",
        "Retain prepared files after temporary storage-verification errors; ordinary cancellation no longer logs a critical error.",
        "Compact settings, short animations with reduced-motion support, and refreshed English/Russian text.",
        "Standalone vkvideo.ru, VK clips and general streams remain unsupported."
      ],
      "ru": [
        "Скачивание выбранных видео из ленты/постов vk.ru/vk.com через inline и ПКМ до и после Play.",
        "Исправлены ошибки проверки источников при массовом скачивании фото VK. Прокрутка не меняет выбранный набор файлов.",
        "Улучшен выбор изображения большего разрешения и добавлено сохранение выбранных медиа из закрытых веб-компонентов.",
        "Подготовленные файлы сохраняются при временных ошибках проверки хранилища; обычная отмена больше не записывается как критическая ошибка.",
        "Компактные настройки, короткие анимации с учётом уменьшения движения и обновлённые русские и английские тексты.",
        "Отдельный vkvideo.ru, клипы VK и общие потоки пока не поддерживаются."
      ]
    }
  },
  {
    "version": "2.5.9",
    "notes": {
      "en": [
        "TikTok Copy link and Download buttons sit below More and appear on video hover or keyboard focus.",
        "Instagram Reels Copy link and Download buttons appear in the selected video’s upper-right corner.",
        "Optional author folders use the posting username of the selected TikTok video or Reel.",
        "Harden local staging cancellation, replacement files and storage-quota handling."
      ],
      "ru": [
        "Кнопки «Копировать ссылку» и «Скачать» в TikTok расположены под «Ещё» и появляются при наведении на видео или фокусе с клавиатуры.",
        "В Instagram Reels кнопки копирования и скачивания расположены в правом верхнем углу выбранного видео.",
        "Необязательные папки авторов используют username публикации выбранного видео TikTok или Reel.",
        "Исправлены отмена подготовки, замена локальных файлов и обработка квоты хранилища."
      ]
    }
  },
  {
    "version": "2.5.8",
    "notes": {
      "en": [
        "Limit inline download controls to tested X, Reddit, Pixiv, RedGIFs and VK pages; remove false controls from unrelated sites.",
        "Add experimental item-bound progressive-video saves for TikTok and Instagram through the browser menu.",
        "Use one Copy icon for X, Instagram, TikTok and YouTube Shorts."
      ],
      "ru": [
        "Inline-кнопки скачивания ограничены проверенными страницами X, Reddit, Pixiv, RedGIFs и VK; ложные кнопки на других сайтах удалены.",
        "Добавлено экспериментальное сохранение прогрессивных видео TikTok и Instagram через ПКМ с привязкой к выбранной публикации.",
        "Для X, Instagram, TikTok и YouTube Shorts используется единая иконка копирования."
      ]
    }
  }
];
