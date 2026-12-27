import { useAlert, useToast, type MediaPoint } from '@cherrystudio/ui/components';
import { v7 as uuid } from 'uuid';

import { useI18n } from '@/frontend/i18n';
import type { VideoTask } from '@/shared/contracts/videos';
import type { Creation } from '@/shared/data/types/creation';
import type {
  BoardInput,
  BoardNode,
  VideoBoard,
  VideoRecipe,
} from '@/shared/data/types/videoBoard';

import type { StudioAsset } from '../utils/assets';
import {
  assetNode,
  cloneNode,
  draftVideo,
  insertNode,
  removeNode,
  replaceNode,
} from '../utils/board';
import { connectNodes, detachInput, followVideo, mediaForNode, placeRecipe } from '../utils/links';
import { recipeFromReceipt, recipeFromTask } from '../utils/submission';
import type { useStudioDocument } from './useStudioDocument';
import type { useStudioNavigation } from './useStudioNavigation';

export function useCanvasActions(
  { board, dispatch }: ReturnType<typeof useStudioDocument>,
  nav: ReturnType<typeof useStudioNavigation>,
  receipts: ReadonlyMap<string, Creation>,
) {
  const { alert } = useAlert();
  const { toast } = useToast();
  const { t } = useI18n();
  function edit(next: VideoBoard, group?: symbol) {
    dispatch({ type: 'edit', board: next, group });
  }
  function focus(next: VideoBoard) {
    const node = next.nodes.find((item) => item.id === next.focus);
    if (node) nav.focus(node);
    else nav.showBoard();
  }
  function place(next: VideoBoard) {
    edit(next);
    focus(next);
  }
  function add(kind: 'video' | 'text', point: MediaPoint) {
    const node =
      kind === 'video'
        ? draftVideo(point)
        : { kind: 'text' as const, id: uuid(), x: point.x, y: point.y, text: '' };
    const next = insertNode(board, node);
    edit(next);
    const added = next.nodes.at(-1)!;
    nav.focus(added);
    nav.inspect(added.id, kind);
  }
  function openDraft(next: VideoBoard) {
    if (!next.focus) return invalid();
    edit(next);
    focus(next);
    nav.inspect(next.focus, 'video');
  }
  function editDraft(recipe: VideoRecipe) {
    openDraft(placeRecipe(board, receipts, nav.center(), recipe));
  }
  function branch(node: Extract<BoardNode, { kind: 'video' }>) {
    openDraft(cloneNode(board, node));
  }
  function remix(receipt: Creation, task?: VideoTask) {
    const existing = board.nodes.find((n) => n.kind === 'video' && n.run?.intentId === receipt.id);
    if (existing?.kind === 'video') return branch(existing);
    if (task?.intentId === receipt.id) return editDraft(recipeFromTask(task));
    if (!receipt.files.input.length) return editDraft(recipeFromReceipt(receipt));
    nav.push({ kind: 'remix', id: receipt.id });
  }
  function follow(asset: StudioAsset, mode: 'extend' | 'edit') {
    const next = followVideo(board, receipts, asset, nav.center(), mode);
    if (next) openDraft(next);
    else invalid();
  }
  function importAssets(assets: StudioAsset[], point: MediaPoint) {
    const next = assets.reduce((value, asset) => insertNode(value, assetNode(point, asset)), board);
    place(next);
  }
  function choose(asset: StudioAsset) {
    const { page } = nav;
    if (page.kind !== 'assets' && page.kind !== 'preview') return;
    const target = page.target;
    if (!target) return importAssets([asset], page.point ?? nav.center());
    const recipient = board.nodes.find((node) => node.id === target.id);
    if (recipient?.kind !== 'video' || recipient.run) return;
    if (asset.fileId === target.replaceFileId) {
      nav.inspect(recipient.id, 'video');
      return;
    }
    if (
      target.role === 'referenceImage' &&
      recipient.recipe.inputs.some(
        (item) => item.role === target.role && item.fileId === asset.fileId,
      )
    ) {
      toast.show({ label: t('chat.filePicker.alreadyAdded') });
      return;
    }
    const previous = board.nodes.find(
      (node) => node.kind === 'asset' && node.fileId === asset.fileId,
    );
    const source = previous ?? assetNode({ x: recipient.x - 300, y: recipient.y }, asset);
    const next = connectNodes(
      previous ? board : insertNode(board, source),
      receipts,
      source.id,
      target.id,
      target,
    );
    if (next) {
      edit(next);
      nav.inspect(recipient.id, 'video');
    } else invalid();
  }
  function invalid() {
    toast.show({ label: t('videoStudio.linkError'), variant: 'danger' });
  }
  function open(node: BoardNode) {
    if (node.kind === 'asset') nav.push({ kind: 'preview', asset: node });
    else nav.inspect(node.id, node.kind);
  }
  function remove(node: BoardNode) {
    alert.confirm({
      title: t('videoStudio.remove'),
      description: t(
        board.sequence.some((entry) => 'nodeId' in entry && entry.nodeId === node.id)
          ? 'videoStudio.removeSceneHint'
          : 'videoStudio.removeHint',
      ),
      confirmLabel: t('videoStudio.remove'),
      role: 'destructive',
      onConfirm: () => edit(removeNode(board, node.id)),
    });
  }
  function move(id: string, point: MediaPoint) {
    const node = board.nodes.find((item) => item.id === id);
    if (node) edit(replaceNode(board, { ...node, x: point.x, y: point.y }));
  }
  function propose(from: string, to: string | MediaPoint) {
    const origin = board.nodes.find((item) => item.id === from);
    const target = typeof to === 'string' ? board.nodes.find((n) => n.id === to) : undefined;
    if (
      !origin ||
      from === to ||
      (typeof to === 'string' && target?.kind !== 'video') ||
      (origin.kind !== 'text' && !mediaForNode(origin, receipts))
    )
      return invalid();
    nav.push({ kind: 'connect', from, to });
  }
  function connect(from: string, to: string | MediaPoint, role?: BoardInput['role']) {
    const next = connectNodes(board, receipts, from, to, role && { role });
    if (next) place(next);
    else invalid();
  }
  function detach(index: 'text' | number) {
    const { page } = nav;
    if (page.kind !== 'port') return;
    const node = board.nodes.find((item) => item.id === page.id);
    if (node?.kind === 'video') place(detachInput(board, node, index));
  }
  function copy(node: BoardNode) {
    place(cloneNode(board, node));
  }
  return {
    add,
    choose,
    editDraft,
    branch,
    connect,
    copy,
    detach,
    edit,
    follow,
    importAssets,
    move,
    open,
    place,
    propose,
    remix,
    remove,
  };
}
