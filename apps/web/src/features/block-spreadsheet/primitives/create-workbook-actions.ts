import { t } from '@app/lib/i18n';
import { type Accessor, createSignal, onCleanup } from 'solid-js';
import type { WorkbookCalculation } from '../core/calculation';
import { createChartReader } from '../core/chart-data';
import {
  type WorkbookFileData,
  XLSX_MAX_BYTES,
} from '../core/workbook-file-types';
import type { SpreadsheetStore } from './create-spreadsheet-store';
import { createSpreadsheetMessage } from './spreadsheet-message';
import { exportWorkbookFile, importWorkbookFile } from './workbook-file-client';

export function createWorkbookActions(options: {
  store: SpreadsheetStore;
  values: Accessor<WorkbookCalculation>;
  calculationReady: Accessor<boolean>;
  commit: () => void;
  onExport: (bytes: Uint8Array) => void;
  /** Full-parity backend export for live `.xlsx`/`.xlsm` (`sheets_core`) workbooks. */
  onExportOffice?: (signal: AbortSignal) => Promise<void>;
}) {
  const [busy, setBusy] = createSpreadsheetMessage();
  const [notice, setNotice] = createSpreadsheetMessage();
  const [preview, setPreview] = createSignal<{
    name: string;
    data: WorkbookFileData;
    revision: ReturnType<SpreadsheetStore['workbook']>;
  }>();
  const [importMode, setImportMode] = createSignal<'append' | 'replace'>(
    'append'
  );
  const [importError, setImportError] = createSpreadsheetMessage();
  const [importing, setImporting] = createSignal(false);
  const [importProgress, setImportProgress] = createSignal(0);
  const [sheetDialog, setSheetDialog] = createSignal<{
    kind: 'rename' | 'delete';
    id: string;
    name: string;
  }>();
  const [sheetName, setSheetName] = createSignal('');
  const [sheetError, setSheetError] = createSpreadsheetMessage();
  let pending: AbortController | undefined;
  onCleanup(() => pending?.abort());

  function changeSheet(action: () => void) {
    options.commit();
    setNotice('');
    try {
      action();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : () => t('spreadsheetEditor.updateSheetFailed')
      );
    }
  }
  function openSheetDialog(kind: 'rename' | 'delete', id: string) {
    options.commit();
    const sheet = options.store.sheets().find((sheet) => sheet.id === id);
    if (!sheet || !options.store.canEdit()) return;
    setSheetName(sheet.name);
    setSheetError('');
    setSheetDialog({ kind, ...sheet });
  }
  function confirmSheetDialog() {
    const dialog = sheetDialog();
    if (!dialog || !options.store.canEdit()) return;
    try {
      if (dialog.kind === 'rename')
        options.store.renameSheet(dialog.id, sheetName());
      // Charts reading the sheet keep the values they show.
      else
        options.store.deleteSheet(
          dialog.id,
          createChartReader(options.store.workbook, options.values)
        );
      setSheetDialog(undefined);
    } catch (error) {
      setSheetError(
        error instanceof Error
          ? error.message
          : () => t('spreadsheetEditor.updateSheetFailed')
      );
    }
  }
  async function importExcel(file: File) {
    if (!options.store.canEdit()) return;
    if (!/\.xls[xm]$/i.test(file.name)) {
      setNotice(() => t('spreadsheetEditor.chooseExcelFile'));
      return;
    }
    if (file.size > XLSX_MAX_BYTES) {
      setNotice(() =>
        t('spreadsheetEditor.excelFileLimit', {
          size: XLSX_MAX_BYTES / 1024 / 1024,
        })
      );
      return;
    }
    pending?.abort();
    const current = new AbortController();
    pending = current;
    setPreview(undefined);
    setImportError('');
    setBusy(() => t('spreadsheetEditor.readingWorkbook'));
    setNotice('');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (current.signal.aborted || !options.store.canEdit()) return;
      const data = await importWorkbookFile(bytes, current.signal);
      if (current.signal.aborted || !options.store.canEdit()) return;
      options.commit();
      setImportMode('append');
      setImportError('');
      setPreview({ name: file.name, data, revision: options.store.workbook() });
    } catch (error) {
      if (!current.signal.aborted)
        setNotice(
          error instanceof Error
            ? error.message
            : () => t('spreadsheetEditor.readWorkbookFailed')
        );
    } finally {
      if (pending === current) {
        pending = undefined;
        setBusy('');
      }
    }
  }
  async function confirmImport() {
    const current = preview();
    if (!current || importing() || !options.store.canEdit()) return;
    // Show the pending dialog before writing begins. Hidden tabs never
    // paint; the timeout covers them.
    setImportProgress(0);
    setImporting(true);
    await new Promise((resolve) => {
      globalThis.requestAnimationFrame?.(() => setTimeout(resolve));
      setTimeout(resolve, 50);
    });
    try {
      if (preview() !== current || !options.store.canEdit()) return;
      if (importMode() === 'replace') {
        if (current.revision !== options.store.workbook()) {
          setImportError(() => t('spreadsheetEditor.importPreviewChanged'));
          return;
        }
        await options.store.replaceWorkbook(current.data.sheets, {
          onProgress: setImportProgress,
          images: current.data.images,
        });
      } else
        await options.store.appendSheets(current.data.sheets, {
          onProgress: setImportProgress,
          images: current.data.images,
        });
      setNotice(() =>
        t('spreadsheetEditor.importedSheets', {
          count: current.data.sheets.length,
          file: current.name,
        })
      );
      setPreview(undefined);
    } catch (error) {
      setImportError(
        error instanceof Error
          ? error.message
          : () => t('spreadsheetEditor.importWorkbookFailed')
      );
    } finally {
      setImporting(false);
    }
  }
  async function exportExcel() {
    options.commit();
    const useOfficeExport =
      options.store.isOfficeWorkbook() && !!options.onExportOffice;
    if ((!useOfficeExport && !options.calculationReady()) || busy()) return;
    const current = new AbortController();
    pending = current;
    setBusy(() => t('spreadsheetEditor.preparingDownload'));
    setNotice('');
    try {
      if (useOfficeExport && options.onExportOffice) {
        await options.onExportOffice(current.signal);
        if (current.signal.aborted) return;
        setNotice('Excel workbook downloaded');
        return;
      }
      const workbook = options.store.workbook();
      const keys = workbook.flatMap((sheet) =>
        (sheet.metadata?.drawings ?? []).flatMap((drawing) =>
          drawing.type === 'image' ? [drawing.image] : []
        )
      );
      const result = await exportWorkbookFile(
        {
          ...(keys.length && { images: options.store.images(keys) }),
          sheets: workbook.map((sheet) => ({
            name: sheet.name,
            metadata: sheet.metadata,
            cells: sheet.cells,
            rowCount: sheet.layout.rowCount,
            columnWidths: sheet.layout.columnWidths,
            values: options.values()[sheet.id],
          })),
        },
        current.signal
      );
      if (current.signal.aborted) return;
      options.onExport(result.bytes);
      setNotice(
        result.warnings.join(' · ') ||
          (() => t('spreadsheetEditor.workbookDownloaded'))
      );
    } catch (error) {
      if (!current.signal.aborted)
        setNotice(
          error instanceof Error
            ? error.message
            : () => t('spreadsheetEditor.exportWorkbookFailed')
        );
    } finally {
      if (pending === current) {
        pending = undefined;
        setBusy('');
      }
    }
  }
  return {
    busy,
    notice,
    clearNotice: () => setNotice(''),
    preview,
    importMode,
    setImportMode,
    importError,
    confirmImport,
    importing,
    importProgress,
    closePreview: () => setPreview(undefined),
    importExcel,
    exportExcel,
    sheetDialog,
    sheetName,
    setSheetName,
    sheetError,
    confirmSheetDialog,
    closeSheetDialog: () => setSheetDialog(undefined),
    openSheetDialog,
    selectSheet: (id: string) =>
      changeSheet(() => options.store.setActiveSheet(id)),
    addSheet: () => changeSheet(() => options.store.addSheet()),
    duplicateSheet: (id: string) =>
      changeSheet(() => options.store.duplicateSheet(id)),
    moveSheet: (id: string, index: number) =>
      changeSheet(() => options.store.moveSheet(id, index)),
  };
}
