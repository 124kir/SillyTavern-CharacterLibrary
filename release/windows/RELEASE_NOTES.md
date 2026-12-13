# Character Library **7.15.3** + **cl-helper 1.12.21** · SillyTavern 1.19.1 · Node.js ≥22.15.0

This local candidate combines Character Studio, Portrait Studio, Smart Summary, Smart Compare and improved import matching. Install both components from the same reviewed commit. The separate public preview retains its own catalog restrictions.

Локальный кандидат объединяет Character Studio, Portrait Studio, Smart Summary, Smart Compare и улучшенный подбор совпадений при импорте. Устанавливайте оба компонента из одного проверенного коммита. Ограничения каталогов отдельной публичной редакции preview сохраняются.

---

# Character Library 7.15.1

Character Library 7.15.1 with cl-helper 1.12.19 adds a Character Tavern portrait fallback, remembers local and catalog sorting, and compares two card definitions after request review. See Library Intelligence for the data, context limits and cache used by Smart Compare. Follow the [Windows pilot instructions](README.md) with an isolated data root. Details for the exact build appear in Verify output and BUILD-COMMIT.

Расширение 7.15.1 и cl-helper 1.12.19 устанавливаются парой. В этой версии исправлен резервный маршрут превью Character Tavern, добавлены запоминание сортировки и Smart Compare. Сначала проверьте пакет на отдельном экземпляре SillyTavern. В архиве есть инструкции проверки, обновления и отката, а также описание Smart Search, рекомендаций и ревизии. Локальная Ollama опциональна. Платные режимы открывают окно просмотра запроса.

## Character Library 7.11.5 — Large PNG Catalog Fix

Large PNG cards are indexed using bounded metadata reads. The gallery loads before chat activity is checked. An unavailable chat date stays unknown and does not mark the card catalog incomplete. Includes cl-helper 1.12.13.

## Previous release

## English

The compact profile catalog in cl-helper 1.12.10 retains verified entries when a file is temporarily unreadable. Chat activity is derived from profile-local metadata in memory. Catalog state is visible while checking or recovering. The helper keeps a recoverable file cache and reprocesses changed PNGs. The character editor and full card reader use SillyTavern's existing paths. Opening a card loads its details on demand. The library uses the previous list when the catalog endpoint is unavailable.

Avatar and gallery requests share concurrent thumbnail work. Populate runs as a bounded profile-scoped job with cancellation.

## Русский

Character Library открывается по компактному каталогу профиля из cl-helper 1.12.9. Helper хранит восстанавливаемый файловый кэш и перечитывает изменённые PNG. Редактор и чтение полных карточек используют штатные маршруты SillyTavern. Детали загружаются при открытии карточки. Если компактный каталог недоступен, библиотека использует прежний список.

Одновременные запросы одинаковых миниатюр используют одну обработку. Populate ограничивает фоновую нагрузку, показывает состояние текущего профиля и поддерживает отмену.
