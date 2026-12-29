import { AdaptiveGrid } from '../../../layout/adaptive-grid';
import { Typography } from '../../typography';
import { Action } from './actions';
import { Breakdown, Chart } from './charts';
import { Choice, Dates, Field, Range, StepperField, SwitchField, TabPicker } from './controls';
import { Diagram, Photo, Source } from './illustrations';
import { Disclosure, Group, Pages, Row, Stack } from './layout';
import {
  Alert,
  Detail,
  Divider,
  Heading,
  Icon,
  ListItem,
  Metrics,
  Progress,
  Status,
} from './values';

export const CardContent = {
  Text: Typography.Body,
  Caption: Typography.Caption,
  Description: Typography.Description,
  Action,
  Alert,
  Breakdown,
  Chart,
  Choice,
  Dates,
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
  Switch: SwitchField,
  Tabs: TabPicker,
} as const;
