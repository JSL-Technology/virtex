/**
 * Los gestos, en un solo sitio.
 *
 * Un punto de entrada y no imports sueltos por archivo: quien busca «cómo se hace una lista aquí»
 * encuentra la respuesta entera, y añadir un gesto más exige tocar este índice, que es donde se ve
 * si hace falta.
 */
export { ListShellComponent } from './list-shell.component';
export { DocumentShellComponent, type DocumentTone } from './document-shell.component';
export { DraftShellComponent, type DraftProblem } from './draft-shell.component';
export { draftProblems, lineMessage, lineProblem, problemForControl, applyServerFieldErrors } from './draft-validation';
export {
  InboxShellComponent,
  type InboxItem,
  type InboxSection,
} from './inbox-shell.component';
export { PageShellComponent } from './page-shell.component';
export { NoticeShellComponent } from './notice-shell.component';
export { InboxListComponent } from './inbox-list.component';
