import { AnswerCard } from './card';
import { Carousel } from './carousel';
import { AnswerPending, AnswerSkeleton } from './indicator';
import { AnswerNavigation } from './navigation';
import { AnswerPage } from './page';
import { AnswerReader } from './reader';
import { AnswerTranscript } from './transcript';

export type { AnswerReaderHandle, AnswerReaderProps } from './reader';
export const AnswerCarousel = Object.assign(Carousel, {
  Reader: AnswerReader,
  Page: AnswerPage,
  Transcript: AnswerTranscript,
  Card: AnswerCard,
  Navigation: AnswerNavigation,
  Skeleton: AnswerSkeleton,
  Pending: AnswerPending,
});
export type { AnswerCarouselProps } from './carousel';
export type { ExpandAnswerRequest, AnswerFrame } from './frame';
export type { AnswerState } from './indicator';
