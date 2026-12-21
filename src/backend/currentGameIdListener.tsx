import { setCurrentGameId } from '../redux-modules/extraActions';
import { powerLimit } from './power';
import { store } from '../redux-modules/store';
import { extractCurrentGameId } from './utils';

let intervalId: undefined | number;

export const currentGameIdListener = () => {
  let synced: string | undefined;
  let syncing = false;
  let candidate: string | undefined;
  intervalId = window.setInterval(() => {
    const {
      ui: { currentGameId: oldGameId }
    } = store.getState();
    const currentGameId = extractCurrentGameId();
    // Ignore a transient empty app during Steam navigation.
    if (candidate !== currentGameId) {
      candidate = currentGameId;
      return;
    }
    if (!syncing && synced !== currentGameId) {
      syncing = true;
      powerLimit('sync', currentGameId).then(result => {
        if (result.game === currentGameId) synced = currentGameId;
        if (result.error) console.warn('Legion Decky power profile:', result.error);
      }).catch(() => {}).finally(() => { syncing = false; });
    }
    if (oldGameId !== currentGameId) {
      store.dispatch(setCurrentGameId(currentGameId));
    }
  }, 1000);

  return () => clearInterval(intervalId);
};
