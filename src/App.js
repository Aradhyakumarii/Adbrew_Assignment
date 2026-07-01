import { useState, useEffect, useCallback, useRef } from 'react';
import './App.css';
import { fetchTodos, createTodo, updateTodo, deleteTodo, TodoApiError } from './todoApi';

export function App() {
  const [todos, setTodos] = useState([]);
  const [newTodoText, setNewTodoText] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingIds, setPendingIds] = useState(() => new Set()); // per-row in-flight state
  const [error, setError] = useState(null);

  // Guards against out-of-order responses when loadTodos is called more
  // than once in quick succession (e.g. mount + manual refresh).
  const requestIdRef = useRef(0);

  const loadTodos = useCallback(async (signal) => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const data = await fetchTodos({ signal });
      // Only apply this response if it's still the latest request and the
      // component hasn't been told to abort in the meantime.
      if (requestId === requestIdRef.current) {
        setTodos(data);
      }
    } catch (err) {
      if (err?.name === 'AbortError') return; // unmounted or superseded — ignore
      if (requestId === requestIdRef.current) {
        setError('Could not load todos. Is the API running?');
        console.error(err);
      }
    } finally {
      if (requestId === requestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  // Load todos once on mount; cancel the request if we unmount before it resolves.
  useEffect(() => {
    const controller = new AbortController();
    loadTodos(controller.signal);
    return () => controller.abort();
  }, [loadTodos]);

  const handleSubmit = async (event) => {
    event.preventDefault(); // stop the default full-page reload
    if (!newTodoText.trim() || isSubmitting) return;

    setIsSubmitting(true);
    setError(null);
    try {
      await createTodo(newTodoText);
      setNewTodoText('');
      await loadTodos(); // refresh the list from the source of truth
    } catch (err) {
      setError(
        err instanceof TodoApiError
          ? err.message
          : 'Could not create todo. Please try again.'
      );
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const setRowPending = (id, isPending) => {
    setPendingIds((prev) => {
      const next = new Set(prev);
      if (isPending) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleToggleComplete = async (todo) => {
    if (pendingIds.has(todo.id)) return;
    setRowPending(todo.id, true);
    setError(null);

    // Optimistic update, rolled back on failure.
    const previousTodos = todos;
    setTodos((prev) =>
      prev.map((t) => (t.id === todo.id ? { ...t, completed: !t.completed } : t))
    );

    try {
      await updateTodo(todo.id, { completed: !todo.completed });
    } catch (err) {
      setTodos(previousTodos); // rollback
      setError(
        err instanceof TodoApiError
          ? err.message
          : 'Could not update todo. Please try again.'
      );
      console.error(err);
    } finally {
      setRowPending(todo.id, false);
    }
  };

  const handleDelete = async (todo) => {
    if (pendingIds.has(todo.id)) return;
    setRowPending(todo.id, true);
    setError(null);

    const previousTodos = todos;
    setTodos((prev) => prev.filter((t) => t.id !== todo.id)); // optimistic

    try {
      await deleteTodo(todo.id);
    } catch (err) {
      setTodos(previousTodos); // rollback
      setError(
        err instanceof TodoApiError
          ? err.message
          : 'Could not delete todo. Please try again.'
      );
      console.error(err);
    } finally {
      setRowPending(todo.id, false);
    }
  };

  return (
    <div className="App">
      <div>
        <h1>List of TODOs</h1>
        {error && <p role="alert" className="App-error">{error}</p>}
        {isLoading ? (
          <p>Loading...</p>
        ) : todos.length === 0 ? (
          <p>No todos yet — add one below.</p>
        ) : (
          <ul>
            {todos.map((todo) => {
              const isPending = pendingIds.has(todo.id);
              return (
                <li key={todo.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!todo.completed}
                      disabled={isPending}
                      onChange={() => handleToggleComplete(todo)}
                    />
                    <span
                      style={{
                        textDecoration: todo.completed ? 'line-through' : 'none',
                        marginLeft: '6px',
                        opacity: isPending ? 0.5 : 1,
                      }}
                    >
                      {todo.text}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => handleDelete(todo)}
                    disabled={isPending}
                    style={{ marginLeft: '10px' }}
                    aria-label={`Delete "${todo.text}"`}
                  >
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div>
        <h2>Create a ToDo</h2>
        <form onSubmit={handleSubmit}>
          <div>
            <label htmlFor="todo">ToDo: </label>
            <input
              id="todo"
              type="text"
              value={newTodoText}
              onChange={(e) => setNewTodoText(e.target.value)}
              disabled={isSubmitting}
              maxLength={500}
            />
          </div>
          <div style={{ marginTop: '5px' }}>
            <button type="submit" disabled={isSubmitting || !newTodoText.trim()}>
              {isSubmitting ? 'Adding...' : 'Add ToDo!'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default App;