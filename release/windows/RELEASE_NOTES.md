# Character Library 7.11.5 — Large PNG Catalog Fix

Large PNG cards are indexed using bounded metadata reads. The gallery loads before chat activity is checked. An unavailable chat date stays unknown and does not mark the card catalog incomplete. Includes cl-helper 1.12.13.

## Previous release

## English

The compact profile catalog in cl-helper 1.12.10 retains verified entries when a file is temporarily unreadable. Chat activity is derived from profile-local metadata in memory. Catalog state is visible while checking or recovering. The helper keeps a recoverable file cache and reprocesses changed PNGs. The character editor and full card reader use SillyTavern's existing paths. Opening a card loads its details on demand. The library uses the previous list when the catalog endpoint is unavailable.

Avatar and gallery requests share concurrent thumbnail work. Populate runs as a bounded profile-scoped job with cancellation.

## Русский

Character Library открывается по компактному каталогу профиля из cl-helper 1.12.9. Helper хранит восстанавливаемый файловый кэш и перечитывает изменённые PNG. Редактор и чтение полных карточек используют штатные маршруты SillyTavern. Детали загружаются при открытии карточки. Если компактный каталог недоступен, библиотека использует прежний список.

Одновременные запросы одинаковых миниатюр используют одну обработку. Populate ограничивает фоновую нагрузку, показывает состояние текущего профиля и поддерживает отмену.
