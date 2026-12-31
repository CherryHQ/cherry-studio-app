import { CardAction, ActionNote, ActionScroll } from './actions';
import {
  CardFieldLabel,
  CardForm,
  CardInput,
  CardNote,
  ControlField,
  InlineGuidanceRow,
  NumberedOptionRow,
} from './fields';
import {
  CardBody,
  CardOverlay,
  ComposerSlot,
  ComposerStack,
  InlineCard,
  InteractionCardRoot,
} from './frame';
import { CardHeader, CollapsedBar, DetailValue } from './header';
import { CardPreview } from './preview';
import { Attachment, Details, Path, Summary } from './review';
import { Answer, Response, SheetBody } from './sheet';

export const InteractionCard = Object.assign(InteractionCardRoot, {
  Action: CardAction,
  ActionNote,
  ActionScroll,
  Body: CardBody,
  Collapsed: CollapsedBar,
  ComposerSlot,
  ComposerStack,
  Control: ControlField,
  DetailValue,
  FieldLabel: CardFieldLabel,
  Form: CardForm,
  Guidance: InlineGuidanceRow,
  Header: CardHeader,
  Inline: InlineCard,
  Input: CardInput,
  Note: CardNote,
  Option: NumberedOptionRow,
  Overlay: CardOverlay,
  Preview: CardPreview,
  Attachment,
  Details,
  Path,
  Summary,
  SheetBody,
  Answer,
  Response,
});
