/** 横から出すものの名前。ボタンと、出すほうの両方が使う。 */

export const DRAWER = 'pull-drawer';
export const showPull = (): void =>
  document.querySelector<HTMLDialogElement>(`#${DRAWER}`)?.showModal();

export const ROLE_DRAWER = 'role';
