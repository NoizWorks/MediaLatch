# Security Policy / Политика безопасности

[Русский](#русский) · [English](#english)

## Русский

### Статус проекта

Весь исходный код доступен по [лицензии MIT](LICENSE). MediaLatch поддерживается частично. Сейчас проект не в приоритете, обновления выходят по мере возможности. PR и форки приветствуются. Ответ и выпуск исправлений не гарантированы.

### Сообщить об уязвимости

Сообщайте об уязвимостях по электронной почте. Для обычных ошибок используйте Issues.

- Email: [always1337@vk.com](mailto:always1337@vk.com), тема `MediaLatch security`.
- Issues: [NoizWorks/MediaLatch](https://github.com/NoizWorks/MediaLatch/issues).

Не публикуйте действующий эксплойт или чувствительные данные в Issues. Подробности уязвимости отправляйте на почту.

Укажите версию расширения, браузер/ОС, минимальные шаги воспроизведения, ожидаемый и фактический результат, возможное влияние. Прикладывайте обезличенный пример или короткий PoC. Не отправляйте cookies, токены, закрытые ключи, подписанные ссылки, приватные файлы или полный необработанный Debug-отчёт; при необходимости сначала согласуйте способ передачи чувствительных данных.

### Границы проверки

Особенно полезны сообщения о переходе границ между страницей и расширением, неверной авторизации привилегированных сообщений, утечке локальных данных, обходе проверки URL/редиректов, путей и типов файлов, непреднамеренной перезаписи и выполнении непроверенного кода. Ошибки сохранения и интерфейса без влияния на безопасность можно отправлять в обычные Issues.

Проверяйте на собственном профиле и тестовых данных. Не затрагивайте чужие аккаунты, файлы или инфраструктуру. Уязвимости самого Chromium и сторонних сервисов направляйте их владельцам; если проблема затрагивает интеграцию MediaLatch, укажите это в сообщении.

### Разбор и раскрытие

Если вы используете форк, сообщите о проблеме его разработчикам. Согласуйте с ними сроки раскрытия.

## English

### Maintenance status

The full source is available under the [MIT License](LICENSE). MediaLatch is partially maintained. Updates are a low priority and come as time permits. Pull requests and forks are welcome. A reply or a fix is not guaranteed.

### Report a vulnerability

Email vulnerability reports privately. Use Issues for ordinary bugs.

- Email: [always1337@vk.com](mailto:always1337@vk.com), subject `MediaLatch security`.
- Issues: [NoizWorks/MediaLatch](https://github.com/NoizWorks/MediaLatch/issues).

Do not post a working exploit or sensitive data in public Issues. Send vulnerability details by email.

Include the extension version, browser/OS, minimal reproduction steps, expected and actual behavior, and potential impact. Use a redacted fixture or small proof of concept. Do not send cookies, tokens, private keys, signed URLs, private files or an unreviewed raw Debug export. Agree on a suitable transfer method first if sensitive evidence is necessary.

### Testing scope

Useful reports include page-to-extension trust-boundary failures, unauthorized privileged messages, local-data disclosure, URL/redirect/path/type-check bypasses, unintended overwrites and execution of untrusted code. Ordinary saving or UI bugs without security impact can go to Issues.

Test with your own profile and fixtures. Do not affect other people's accounts, files or infrastructure. Report Chromium and third-party service vulnerabilities to their maintainers; describe any MediaLatch integration impact separately.

### Triage and disclosure

If you use a fork, contact its maintainers and coordinate disclosure with them.
