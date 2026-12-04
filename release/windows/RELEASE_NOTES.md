# Character Library 7.11.1

## English

The library opens from a compact profile-scoped catalog in cl-helper 1.12.9. The helper keeps a recoverable file cache and reprocesses changed PNGs. The character editor and full card reader use SillyTavern's existing paths. Opening a card loads its details on demand. The library uses the previous list when the catalog endpoint is unavailable.

Avatar and gallery requests share concurrent thumbnail work. Populate runs as a bounded profile-scoped job with cancellation.

## Русский

Character Library открывается по компактному каталогу профиля из cl-helper 1.12.9. Helper хранит восстанавливаемый файловый кэш и перечитывает изменённые PNG. Редактор и чтение полных карточек используют штатные маршруты SillyTavern. Детали загружаются при открытии карточки. Если компактный каталог недоступен, библиотека использует прежний список.

Одновременные запросы одинаковых миниатюр используют одну обработку. Populate ограничивает фоновую нагрузку, показывает состояние текущего профиля и поддерживает отмену.
