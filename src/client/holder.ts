export const holder = <S, E>(initial: S, step: (state: S, event: E) => S) => {
  let state = initial;
  return {
    read: () => state,
    send: (event: E) => {
      state = step(state, event);
      return state;
    },
  };
};
