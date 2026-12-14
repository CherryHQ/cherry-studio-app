import { CardAction, ActionNote, ActionScroll } from './actions';
import { CardForm, CardInput, ControlField, InlineGuidanceRow, NumberedOptionRow } from './fields';
import { CardBody, CardOverlay, ComposerSlot, ComposerStack, InteractionCardRoot } from './frame';
import { CardHeader, CollapsedBar, DetailValue } from './header';
import { CardPreview } from './preview';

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
  Form: CardForm,
  Guidance: InlineGuidanceRow,
  Header: CardHeader,
  Input: CardInput,
  Option: NumberedOptionRow,
  Overlay: CardOverlay,
  Preview: CardPreview,
});
