import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import './ProjectChat.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000';
const PAGE_SIZE = 50;

const getErrorMessage = (error) =>
  error?.response?.data?.message || error?.message || 'Something went wrong.';

const getInitials = (name = '') =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join('')
    .toUpperCase() || '?';

function Avatar({ person, online = false, showPresence = false }) {
  return (
    <span className="chat-avatar-wrap">
      {person?.avatarUrl ? (
        <img className="chat-avatar" src={person.avatarUrl} alt="" />
      ) : (
        <span className="chat-avatar chat-avatar--initials" aria-hidden="true">
          {getInitials(person?.name || person?.username)}
        </span>
      )}
      {showPresence && (
        <span
          className={`chat-presence${online ? ' is-online' : ''}`}
          aria-label={online ? 'Online' : 'Offline'}
        />
      )}
    </span>
  );
}

function formatTime(value) {
  if (!value) return '';
  return new Date(value).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function ProjectChat({
  projectId,
  user,
  token,
  api,
  getAuthHeaders,
}) {
  const [overview, setOverview] = useState(null);
  const [loadedOverviewProjectId, setLoadedOverviewProjectId] = useState('');
  const [selectedConversationId, setSelectedConversationId] = useState('');
  const [messages, setMessages] = useState([]);
  const [messagesConversationId, setMessagesConversationId] = useState('');
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [sending, setSending] = useState(false);
  const [messageDraft, setMessageDraft] = useState('');
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [onlineUserIds, setOnlineUserIds] = useState(() => new Set());
  const [socketConnected, setSocketConnected] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [socketError, setSocketError] = useState('');
  const [revokedProjectId, setRevokedProjectId] = useState('');
  const socketRef = useRef(null);
  const selectedConversationIdRef = useRef('');
  const messagesEndRef = useRef(null);
  const shouldScrollToLatestRef = useRef(true);
  const accessRevoked = revokedProjectId === projectId;
  const isLoadingOverview =
    loadingOverview || loadedOverviewProjectId !== projectId;

  const fetchOverview = useCallback(async () => {
    const response = await api.get(`/api/chat/projects/${projectId}`, {
      headers: getAuthHeaders(),
    });
    return response.data?.data;
  }, [api, getAuthHeaders, projectId]);

  const applyOverview = useCallback((data) => {
    setOverview(data);
    setLoadedOverviewProjectId(projectId);
    setSelectedConversationId((current) =>
      current || data?.group?.id?.toString() || '',
    );
    setErrorMessage('');
  }, [projectId]);

  const refreshOverview = useCallback(async () => {
    applyOverview(await fetchOverview());
  }, [applyOverview, fetchOverview]);

  useEffect(() => {
    let active = true;
    fetchOverview()
      .then((data) => {
        if (active) applyOverview(data);
      })
      .catch((error) => {
        if (active) {
          setOverview(null);
          setLoadedOverviewProjectId(projectId);
          setErrorMessage(getErrorMessage(error));
        }
      })
      .finally(() => {
        if (active) setLoadingOverview(false);
      });
    return () => {
      active = false;
    };
  }, [applyOverview, fetchOverview, projectId]);

  useEffect(() => {
    selectedConversationIdRef.current = selectedConversationId;
  }, [selectedConversationId]);

  const conversations = useMemo(
    () => (overview ? [overview.group, ...overview.conversations] : []),
    [overview],
  );
  const selectedConversation = conversations.find(
    (conversation) => conversation.id?.toString() === selectedConversationId,
  );
  const currentMessages =
    messagesConversationId === selectedConversationId ? messages : [];
  const currentHasEarlierMessages =
    messagesConversationId === selectedConversationId && hasEarlierMessages;
  const isLoadingMessages =
    loadingMessages || messagesConversationId !== selectedConversationId;

  const markRead = useCallback(async (conversationId) => {
    try {
      await api.post(
        `/api/chat/conversations/${conversationId}/read`,
        {},
        { headers: getAuthHeaders() },
      );
      setOverview((current) => {
        if (!current) return current;
        const clearUnread = (conversation) =>
          conversation.id?.toString() === conversationId
            ? { ...conversation, unreadCount: 0 }
            : conversation;
        return {
          ...current,
          group: clearUnread(current.group),
          conversations: current.conversations.map(clearUnread),
        };
      });
    } catch (error) {
      setSocketError(getErrorMessage(error));
    }
  }, [api, getAuthHeaders]);

  useEffect(() => {
    if (!selectedConversationId) return undefined;
    let active = true;
    shouldScrollToLatestRef.current = true;

    api.get(
      `/api/chat/conversations/${selectedConversationId}/messages`,
      {
        params: { limit: PAGE_SIZE },
        headers: getAuthHeaders(),
      },
    ).then((response) => {
      if (!active) return;
      const loaded = response.data?.data || [];
      setMessages(loaded);
      setMessagesConversationId(selectedConversationId);
      setHasEarlierMessages(loaded.length === PAGE_SIZE);
      void markRead(selectedConversationId);
    }).catch((error) => {
      if (active) {
        setMessages([]);
        setMessagesConversationId(selectedConversationId);
        setHasEarlierMessages(false);
        setErrorMessage(getErrorMessage(error));
      }
    }).finally(() => {
      if (active) setLoadingMessages(false);
    });

    return () => {
      active = false;
    };
  }, [api, getAuthHeaders, markRead, selectedConversationId]);

  useEffect(() => {
    if (!shouldScrollToLatestRef.current) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    shouldScrollToLatestRef.current = false;
  }, [messages]);

  useEffect(() => {
    if (!token || !projectId || accessRevoked) return undefined;
    const socket = io(API_BASE, {
      auth: { token },
      withCredentials: true,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      setSocketError('');
      socket.emit('chat:join-project', { projectId }, (response) => {
        if (!response?.success) {
          setSocketError(response?.message || 'Unable to join project chat.');
          return;
        }
        setOnlineUserIds(new Set(response.data?.onlineUserIds || []));
        const currentId = selectedConversationIdRef.current;
        if (
          currentId &&
          currentId !== response.data?.groupConversationId
        ) {
          socket.emit(
            'chat:join-conversation',
            { conversationId: currentId },
            (joinResponse) => {
              if (!joinResponse?.success) {
                setSocketError(joinResponse?.message || 'Unable to join conversation.');
              }
            },
          );
        }
      });
    });

    socket.on('disconnect', () => setSocketConnected(false));
    socket.on('connect_error', (error) => {
      setSocketConnected(false);
      setSocketError(error.message || 'Chat connection failed.');
    });
    socket.on('chat:error', (payload) => {
      setSocketError(payload?.message || 'Chat action failed.');
    });
    socket.on('chat:new-message', (message) => {
      const conversationId = message.conversationId?.toString();
      const isSelected = selectedConversationIdRef.current === conversationId;
      if (isSelected) {
        shouldScrollToLatestRef.current = true;
        setMessages((current) => (
          current.some((item) => item.id?.toString() === message.id?.toString())
            ? current
            : [...current, message]
        ));
        void markRead(conversationId);
      }

      setOverview((current) => {
        if (!current) return current;
        const updateConversation = (conversation) => {
          if (conversation.id?.toString() !== conversationId) return conversation;
          return {
            ...conversation,
            lastMessageText: message.content,
            lastMessageAt: message.createdAt,
            lastMessageSenderId: message.sender?.id,
            unreadCount: isSelected
              ? 0
              : (conversation.unreadCount || 0) + 1,
          };
        };
        return {
          ...current,
          group: updateConversation(current.group),
          conversations: current.conversations.map(updateConversation),
        };
      });
    });
    socket.on('chat:presence', (presence) => {
      if (presence.projectId?.toString() !== projectId.toString()) return;
      setOnlineUserIds((current) => {
        const next = new Set(current);
        if (presence.status === 'online') next.add(presence.userId.toString());
        else next.delete(presence.userId.toString());
        return next;
      });
    });
    socket.on('chat:member-added', () => {
      void refreshOverview().catch((error) => setSocketError(getErrorMessage(error)));
    });
    socket.on('chat:member-removed', (event) => {
      if (event.userId?.toString() === user.id?.toString()) {
        setRevokedProjectId(projectId);
        setSocketConnected(false);
        return;
      }
      void refreshOverview().catch((error) => setSocketError(getErrorMessage(error)));
    });
    socket.on('chat:access-revoked', (event) => {
      if (event.projectId?.toString() === projectId.toString()) {
        setRevokedProjectId(projectId);
        setSocketConnected(false);
      }
    });

    socket.connect();
    return () => {
      socket.emit('chat:leave-project', { projectId });
      socket.disconnect();
      socketRef.current = null;
    };
  }, [accessRevoked, markRead, projectId, refreshOverview, token, user.id]);

  const selectConversation = (conversation) => {
    const conversationId = conversation.id.toString();
    setSelectedConversationId(conversationId);
    setErrorMessage('');
    if (conversation.type === 'direct' && socketRef.current?.connected) {
      socketRef.current.emit(
        'chat:join-conversation',
        { conversationId },
        (response) => {
          if (!response?.success) {
            setSocketError(response?.message || 'Unable to join conversation.');
          }
        },
      );
    }
  };

  const startDirectConversation = async (member) => {
    setSocketError('');
    try {
      const response = await api.post(
        `/api/chat/projects/${projectId}/direct`,
        { participantId: member.id },
        { headers: getAuthHeaders() },
      );
      const conversation = response.data?.data;
      setOverview((current) => {
        if (!current) return current;
        return {
          ...current,
          conversations: [
            conversation,
            ...current.conversations.filter(
              (item) => item.id?.toString() !== conversation.id?.toString(),
            ),
          ],
        };
      });
      selectConversation(conversation);
    } catch (error) {
      setSocketError(getErrorMessage(error));
    }
  };

  const loadEarlierMessages = async () => {
    if (!currentMessages.length || loadingEarlier) return;
    setLoadingEarlier(true);
    const container = messagesEndRef.current?.parentElement;
    const previousHeight = container?.scrollHeight || 0;
    const previousScrollTop = container?.scrollTop || 0;
    try {
      const response = await api.get(
        `/api/chat/conversations/${selectedConversationId}/messages`,
        {
          params: { limit: PAGE_SIZE, before: currentMessages[0].id },
          headers: getAuthHeaders(),
        },
      );
      const earlier = response.data?.data || [];
      shouldScrollToLatestRef.current = false;
      setMessages((current) => (
        messagesConversationId === selectedConversationId
          ? [...earlier, ...current]
          : earlier
      ));
      setMessagesConversationId(selectedConversationId);
      setHasEarlierMessages(earlier.length === PAGE_SIZE);
      requestAnimationFrame(() => {
        const updatedContainer = messagesEndRef.current?.parentElement;
        if (updatedContainer) {
          updatedContainer.scrollTop =
            previousScrollTop + updatedContainer.scrollHeight - previousHeight;
        }
      });
    } catch (error) {
      setSocketError(getErrorMessage(error));
    } finally {
      setLoadingEarlier(false);
    }
  };

  const sendMessage = (event) => {
    event.preventDefault();
    const content = messageDraft.trim();
    if (!content || sending || !socketRef.current?.connected || !selectedConversation) {
      return;
    }

    setSending(true);
    setSocketError('');
    socketRef.current.emit(
      'chat:send-message',
      { conversationId: selectedConversation.id, content },
      (response) => {
        setSending(false);
        if (!response?.success) {
          setSocketError(response?.message || 'Unable to send message.');
          return;
        }
        setMessageDraft('');
      },
    );
  };

  const handleDraftKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  if (isLoadingOverview) {
    return <section className="panel chat-panel"><p className="loading">Loading project chat…</p></section>;
  }
  if (accessRevoked) {
    return (
      <section className="panel chat-panel">
        <p className="message error" role="alert">Your project access was revoked. Chat is no longer available.</p>
        <button
          className="secondary-btn small"
          type="button"
          onClick={() => {
            setLoadingOverview(true);
            refreshOverview()
              .then(() => setRevokedProjectId(''))
              .catch((error) => setErrorMessage(getErrorMessage(error)))
              .finally(() => setLoadingOverview(false));
          }}
        >
          Check access again
        </button>
      </section>
    );
  }
  if (errorMessage && !overview) {
    return (
      <section className="panel chat-panel">
        <h3>Project chat</h3>
        <p className="message error" role="alert">{errorMessage}</p>
        <button className="secondary-btn small" type="button" onClick={() => {
          setLoadingOverview(true);
          refreshOverview()
            .catch((error) => setErrorMessage(getErrorMessage(error)))
            .finally(() => setLoadingOverview(false));
        }}>Retry</button>
      </section>
    );
  }

  const conversationTitle = selectedConversation?.type === 'group'
    ? overview?.project?.title || 'Project group'
    : selectedConversation?.otherParticipant?.name || 'Private conversation';
  const messagePeerActive = selectedConversation?.type !== 'direct' ||
    selectedConversation?.otherParticipant?.id &&
      overview?.members.some(
        (member) =>
          member.id?.toString() === selectedConversation.otherParticipant.id.toString(),
      );

  return (
    <section className="panel chat-panel">
      <div className="chat-heading">
        <div>
          <p className="eyebrow">Project communication</p>
          <h3>Team chat</h3>
        </div>
        <span className={`chat-connection${socketConnected ? ' is-connected' : ''}`}>
          <span />
          {socketConnected ? 'Live' : 'Connecting'}
        </span>
      </div>

      {(errorMessage || socketError) && (
        <p className="message error chat-notice" role="status">{errorMessage || socketError}</p>
      )}

      <div className="chat-layout">
        <aside className="chat-sidebar" aria-label="Chat conversations and members">
          <div className="chat-sidebar-section">
            <h4>Conversations</h4>
            {conversations.map((conversation) => {
              const isGroup = conversation.type === 'group';
              const other = conversation.otherParticipant;
              const online = other && onlineUserIds.has(other.id?.toString());
              return (
                <button
                  type="button"
                  className={`chat-list-item${selectedConversationId === conversation.id?.toString() ? ' is-selected' : ''}`}
                  key={conversation.id}
                  onClick={() => selectConversation(conversation)}
                >
                  <Avatar
                    person={isGroup ? { name: overview.project.title } : other}
                    online={online}
                    showPresence={!isGroup}
                  />
                  <span className="chat-list-copy">
                    <strong>{isGroup ? 'Project group' : other?.name || 'Former member'}</strong>
                    <small>{conversation.lastMessageText || (isGroup ? 'Everyone in the project' : 'Start a private chat')}</small>
                  </span>
                  {conversation.unreadCount > 0 && (
                    <span className="chat-unread">{conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="chat-sidebar-section chat-member-section">
            <h4>Project members <span>{overview.members.length}</span></h4>
            <div className="chat-member-list">
              {overview.members.map((member) => {
                const isCurrentUser = member.id?.toString() === user.id?.toString();
                const online = onlineUserIds.has(member.id?.toString());
                return (
                  <div className="chat-member-row" key={member.id}>
                    <Avatar person={member} online={online} showPresence />
                    <span className="chat-list-copy">
                      <strong>{member.name}{isCurrentUser ? ' (you)' : ''}</strong>
                      <small>{online ? 'Online' : 'Offline'}</small>
                    </span>
                    {!isCurrentUser && (
                      <button
                        type="button"
                        className="chat-start-button"
                        onClick={() => startDirectConversation(member)}
                        aria-label={`Start a private conversation with ${member.name}`}
                        title={`Message ${member.name}`}
                      >
                        +
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        <div className="chat-conversation">
          <header className="chat-conversation-header">
            <Avatar
              person={
                selectedConversation?.type === 'group'
                  ? { name: overview.project.title }
                  : selectedConversation?.otherParticipant
              }
              online={
                selectedConversation?.otherParticipant &&
                onlineUserIds.has(selectedConversation.otherParticipant.id?.toString())
              }
              showPresence={selectedConversation?.type === 'direct'}
            />
            <div>
              <strong>{conversationTitle}</strong>
              <small>
                {selectedConversation?.type === 'group'
                  ? `${overview.members.length} active project members`
                  : selectedConversation?.otherParticipant &&
                    (onlineUserIds.has(selectedConversation.otherParticipant.id?.toString())
                      ? 'Online'
                      : 'Private conversation')}
              </small>
            </div>
          </header>

          <div className="chat-message-list" aria-live="polite">
            {currentHasEarlierMessages && (
              <button
                type="button"
                className="chat-load-earlier"
                disabled={loadingEarlier}
                onClick={loadEarlierMessages}
              >
                {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
              </button>
            )}
            {isLoadingMessages ? (
              <p className="chat-empty">Loading messages…</p>
            ) : currentMessages.length ? (
              currentMessages.map((message) => {
                const ownMessage = message.sender?.id?.toString() === user.id?.toString();
                return (
                  <article
                    className={`chat-message${ownMessage ? ' is-own' : ''}`}
                    key={message.id}
                  >
                    {!ownMessage && <Avatar person={message.sender} />}
                    <div className="chat-message-body">
                      {!ownMessage && <strong>{message.sender?.name || message.sender?.username || 'Member'}</strong>}
                      <p>{message.content}</p>
                      <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
                    </div>
                  </article>
                );
              })
            ) : (
              <div className="chat-empty">
                <span className="chat-empty-icon">✦</span>
                <strong>No messages yet</strong>
                <span>Start the conversation with your project team.</span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <form className="chat-composer" onSubmit={sendMessage}>
            <textarea
              value={messageDraft}
              onChange={(event) => setMessageDraft(event.target.value.slice(0, 2000))}
              onKeyDown={handleDraftKeyDown}
              placeholder={
                messagePeerActive
                  ? 'Write a message… (Enter to send)'
                  : 'This member is no longer active in the project.'
              }
              maxLength={2000}
              rows={2}
              disabled={!messagePeerActive || !socketConnected}
              aria-label="Message"
            />
            <button
              className="primary-btn"
              type="submit"
              disabled={
                !messageDraft.trim() ||
                sending ||
                !socketConnected ||
                !messagePeerActive
              }
            >
              {sending ? 'Sending…' : 'Send'}
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
