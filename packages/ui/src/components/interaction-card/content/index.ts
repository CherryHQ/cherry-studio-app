import { AdaptiveGrid } from '../../../layout/adaptive-grid';
import { Action } from './actions';
import { Breakdown, Chart } from './charts';
import { Choice, Dates, Field, Range, StepperField, SwitchField, TabPicker } from './controls';
import { Diagram, Photo, Source } from './illustrations';
import { Disclosure, Group, Pages, Row, Stack, Steps } from './layout';
import {
  Alert,
  Caption,
  Description,
  Detail,
  Divider,
  Heading,
  Icon,
  ListItem,
  Metrics,
  Progress,
  Status,
  Text,
} from './values';

export const CardContent = {
  Action,
  Alert,
  Breakdown,
  Caption,
  Chart,
  Choice,
  Dates,
  Description,
  Detail,
  Diagram,
  Disclosure,
  Divider,
  Field,
  Grid: AdaptiveGrid,
  Group,
  Heading,
  Icon,
  ListItem,
  Metrics,
  Pages,
  Photo,
  Progress,
  Range,
  Row,
  Source,
  Stack,
  Status,
  Stepper: StepperField,
  Steps,
  Switch: SwitchField,
  Tabs: TabPicker,
  Text,
} as const;
