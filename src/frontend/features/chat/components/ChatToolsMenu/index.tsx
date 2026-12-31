import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import ImagesIcon from '@cherrystudio/app-icons/icons/images';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import {
  BottomSheet,
  Composer,
  ImageEditor,
  type ImageEdit,
  useToast,
  ActionList,
  Glyph,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useIsFocused } from 'expo-router';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { type ViewInstance } from 'react-native';

import { FeatureGuideTarget, useRecordGuideAction } from '@/frontend/appShell/featureGuide';
import {
  useComposerActions,
  useComposerDocumentPicker,
  useComposerMediaActions,
  useComposerMeta,
  useComposerPresentationActions,
} from '@/frontend/components/Composer';
import type { ComposerAttachmentSource } from '@/frontend/components/Composer/utils/composerAttachments';
import { useI18n } from '@/frontend/i18n';
import { imageEditorLabels } from '@/frontend/utils/imageEditorLabels';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { imageEditGeometry } from '@/shared/utils/imageEditGeometry';

import { FilePickerBottomSheet } from './components/FilePickerBottomSheet';

const logger = loggerService.withContext('ChatToolsMenu');

type ActivePanel<TPanel extends string> =
  | { kind: 'files'; closing: boolean }
  | { kind: 'custom'; id: TPanel; closing: boolean }
  | null;

export type ChatToolsMenuController<TPanel extends string> = {
  panel: TPanel | null;
  open: boolean;
  openPanel: (panel: TPanel) => void;
  closePanel: () => void;
  closeMenu: (afterClose?: () => void) => void;
  completeSelection: () => boolean;
  onPanelClosed: () => void;
};

/**
 * Shared `+` tools sheet shell with media tiles, library file picker, and
 * two-layer dismissal coordination for nested overlay panels.
 */
export function ChatToolsMenu<TPanel extends string = never>({
  allowCreateFolder = true,
  dismissToken,
  enabled,
  isPanelAvailable,
  maxAttachments,
  media,
  mediaDisabled = false,
  onAfterClose,
  renderPanels,
  renderRows,
}: {
  allowCreateFolder?: boolean;
  dismissToken?: string;
  enabled: boolean;
  isPanelAvailable?: (panel: TPanel) => boolean;
  maxAttachments?: number;
  media: 'all' | 'images' | 'none';
  mediaDisabled?: boolean;
  onAfterClose?: () => void;
  renderPanels?: (controller: ChatToolsMenuController<TPanel>) => ReactNode;
  renderRows?: (controller: ChatToolsMenuController<TPanel>) => ReactNode;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const recordGuideAction = useRecordGuideAction();
  const focused = useIsFocused();
  const { inputRef } = useComposerMeta();
  const { runInputReplacement } = useComposerPresentationActions();
  const { addAttachments } = useComposerActions();
  const { captureCameraPhoto, openPhotoLibrary } = useComposerMediaActions();
  const canCrop = enabled && media !== 'none' && !mediaDisabled;
  const [cameraShot, setCameraShot] = useState<ComposerAttachmentSource | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const retakeAfterClose = useRef(false);
  const openDocumentPicker = useComposerDocumentPicker();
  const [isOpen, setIsOpen] = useState(false);
  const [sheetMounted, setSheetMounted] = useState(false);
  const [activePanel, setActivePanel] = useState<ActivePanel<TPanel>>(null);
  if (!enabled && isOpen) {
    setIsOpen(false);
    setActivePanel(null);
    setSheetMounted(false);
  }
  if (!canCrop && (cameraShot !== null || cropOpen)) {
    setCameraShot(null);
    setCropOpen(false);
  }
  if (isOpen && activePanel?.kind === 'files' && (media !== 'all' || mediaDisabled)) {
    setActivePanel(null);
  }
  if (
    isOpen &&
    activePanel?.kind === 'custom' &&
    isPanelAvailable &&
    !isPanelAvailable(activePanel.id)
  ) {
    setActivePanel(null);
  }
  const [shownDismissToken, setShownDismissToken] = useState(dismissToken);
  if (dismissToken !== shownDismissToken) {
    setShownDismissToken(dismissToken);
    if (dismissToken) {
      setIsOpen(false);
      setActivePanel(null);
      setSheetMounted(false);
      setCameraShot(null);
      setCropOpen(false);
    }
  }
  const pendingAction = useRef<(() => void) | undefined>(undefined);
  const triggerRef = useRef<ViewInstance>(null);
  const fileRef = useRef<ViewInstance>(null);
  const closingSurfaces = useRef(new Set<'menu' | 'panel'>());
  const closePanel = useCallback(
    () => setActivePanel((current) => (current ? { ...current, closing: true } : null)),
    [],
  );
  const openPanel = useCallback(
    (id: TPanel) => setActivePanel({ kind: 'custom', id, closing: false }),
    [],
  );
  const closeMenu = useCallback(
    (afterClose?: () => void) => {
      if (closingSurfaces.current.size > 0) return false;
      if (afterClose) pendingAction.current = afterClose;
      closingSurfaces.current = new Set(activePanel ? ['menu', 'panel'] : ['menu']);
      setIsOpen(false);
      return true;
    },
    [activePanel],
  );
  const completeSelection = useCallback(
    () => closeMenu(() => inputRef.current?.focus()),
    [closeMenu, inputRef],
  );

  const surfaceClosed = useCallback(
    (surface: 'menu' | 'panel') => {
      if (surface === 'panel' && closingSurfaces.current.size === 0) {
        setActivePanel((current) => (current?.closing ? null : current));
        return;
      }
      // A preview only hides these sheets; a deliberate close waits for both exit motions.
      if (!closingSurfaces.current.delete(surface) || closingSurfaces.current.size > 0) return;
      setActivePanel(null);
      setSheetMounted(false);
      onAfterClose?.();
      const action = pendingAction.current;
      pendingAction.current = undefined;
      action?.();
    },
    [onAfterClose],
  );
  const onPanelClosed = useCallback(() => surfaceClosed('panel'), [surfaceClosed]);

  function handlePickerError(error: unknown) {
    logger.warn('Media picker failed', error instanceof Error ? error : { error });
    toast.show({ label: t('chat.filePicker.uploadFailed'), variant: 'danger' });
  }

  function openMedia(openPicker: () => Promise<void>) {
    closeMenu(() => void openPicker().catch(handlePickerError));
  }

  async function captureForCrop() {
    const shot = await captureCameraPhoto();
    if (shot) {
      setCameraShot(shot);
      setCropOpen(true);
    }
  }

  function cancelCrop() {
    if (!cropOpen) return;
    retakeAfterClose.current = true;
    setCropOpen(false);
  }

  function submitCrop(edit: ImageEdit) {
    if (!cropOpen || !cameraShot || !canCrop) return;
    retakeAfterClose.current = false;
    setCropOpen(false);
    addAttachments([{ ...cameraShot, crop: edit.crop }]);
  }

  function cropClosed() {
    setCameraShot(null);
    if (retakeAfterClose.current) {
      retakeAfterClose.current = false;
      if (canCrop && focused) {
        void captureForCrop().catch(handlePickerError);
      }
    }
  }

  function openMenu() {
    recordGuideAction('composer.plus_opened');
    const surfaces = closingSurfaces.current;
    if (surfaces.size > 0) return;
    void runInputReplacement(() => {
      // Ignore an opening queued before a newer close, even after that close finishes.
      if (closingSurfaces.current === surfaces) setIsOpen(true);
    });
  }

  const open = isOpen && focused && enabled;
  if (open && !sheetMounted) {
    setSheetMounted(true);
  }
  const panelOpen = open && Boolean(activePanel && !activePanel.closing);
  const panel = activePanel?.kind === 'custom' ? activePanel.id : null;
  const controller = useMemo<ChatToolsMenuController<TPanel>>(
    () => ({
      panel,
      open: panelOpen,
      openPanel,
      closePanel,
      closeMenu,
      completeSelection,
      onPanelClosed,
    }),
    [closeMenu, closePanel, completeSelection, onPanelClosed, openPanel, panel, panelOpen],
  );

  return (
    <>
      <FeatureGuideTarget targetId="chat.composer_plus">
        <ContentStack size="fixed" collapsable={false} ref={triggerRef}>
          <Composer.Action
            accessibilityLabel={t('chat.media.attach')}
            disabled={!enabled}
            onPress={openMenu}
            testID="composer-menu"
          >
            <Glyph icon={PlusIcon} size="navigation" />
          </Composer.Action>
        </ContentStack>
      </FeatureGuideTarget>
      <BottomSheet
        active={activePanel === null || activePanel.closing}
        onClose={() => closeMenu()}
        onClosed={() => surfaceClosed('menu')}
        open={open}
        presentation="overlay"
        returnFocusRef={triggerRef}
        size="content"
        title={t('chat.media.attach')}
        testID="chat-tools-sheet"
      >
        <ActionList>
          {media !== 'none' ? (
            <ActionList.Tiles>
              <ActionList.Tile
                disabled={mediaDisabled}
                icon={<Glyph icon={CameraIcon} size="action" />}
                label={t('chat.media.camera')}
                onPress={() => openMedia(captureForCrop)}
              />
              <ActionList.Tile
                disabled={mediaDisabled}
                icon={<Glyph icon={ImagesIcon} size="action" />}
                label={t('chat.media.photos')}
                onPress={() => openMedia(openPhotoLibrary)}
              />
              {media === 'all' ? (
                <ActionList.Tile
                  disabled={mediaDisabled}
                  icon={<Glyph icon={FileTextIcon} size="action" />}
                  label={t('chat.media.file')}
                  onPress={() => setActivePanel({ kind: 'files', closing: false })}
                  ref={fileRef}
                />
              ) : null}
            </ActionList.Tiles>
          ) : null}
          {sheetMounted && renderRows ? (
            <ChatToolsMenuRowsSlot controller={controller} render={renderRows} />
          ) : null}
        </ActionList>
      </BottomSheet>
      {cameraShot ? (
        <BottomSheet
          dismissible={false}
          onBack={cancelCrop}
          onClose={cancelCrop}
          onClosed={cropClosed}
          open={cropOpen && focused && canCrop}
          presentation="overlay"
          size="full"
          title={t('imageEditor.aspect')}
          testID="chat-camera-crop-sheet"
        >
          <ImageEditor
            uri={cameraShot.uri}
            getGeometry={imageEditGeometry}
            labels={imageEditorLabels(t, 'crop')}
            mode="crop"
            onCancel={cancelCrop}
            onSubmit={submitCrop}
            onError={() => {
              retakeAfterClose.current = false;
              setCropOpen(false);
              toast.show({ label: t('fileViewer.previewFailed'), variant: 'danger' });
            }}
          />
        </BottomSheet>
      ) : null}
      {activePanel?.kind === 'files' ? (
        <FilePickerBottomSheet
          allowCreateFolder={allowCreateFolder}
          maxAttachments={maxAttachments}
          onClose={closePanel}
          onClosed={() => surfaceClosed('panel')}
          onSelect={completeSelection}
          onUpload={() => openMedia(openDocumentPicker)}
          open={panelOpen}
          returnFocusRef={fileRef}
        />
      ) : null}
      {(sheetMounted || activePanel !== null) && renderPanels ? (
        <ChatToolsMenuPanelsSlot controller={controller} render={renderPanels} />
      ) : null}
    </>
  );
}

function ChatToolsMenuRowsSlot<TPanel extends string>({
  controller,
  render,
}: {
  controller: ChatToolsMenuController<TPanel>;
  render: (controller: ChatToolsMenuController<TPanel>) => ReactNode;
}) {
  const rows = render(controller);
  return rows ? <ContentStack>{rows}</ContentStack> : null;
}

function ChatToolsMenuPanelsSlot<TPanel extends string>({
  controller,
  render,
}: {
  controller: ChatToolsMenuController<TPanel>;
  render: (controller: ChatToolsMenuController<TPanel>) => ReactNode;
}) {
  return render(controller);
}
