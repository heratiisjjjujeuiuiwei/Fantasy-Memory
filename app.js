import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";

import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

import {
  getDatabase,
  ref,
  push,
  set,
  get,
  onValue,
  runTransaction,
  remove,
  serverTimestamp,
  query,
  orderByChild,
  equalTo
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

// Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyA068MCvlxO7PfEVe2WMu3WYvQ_8BCV7T4",
  authDomain: "fantasy-memory-6a7b3.firebaseapp.com",
  databaseURL: "https://fantasy-memory-6a7b3-default-rtdb.firebaseio.com",
  projectId: "fantasy-memory-6a7b3",
  storageBucket: "fantasy-memory-6a7b3.firebasestorage.app",
  messagingSenderId: "1088980482944",
  appId: "1:1088980482944:web:a3ac4802aeca596829df65"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

// Game settings
const TOTAL_ROUNDS = 3;
const TOTAL_CARDS = 16;
const SYMBOLS = ["🌙", "⭐", "🔮", "🦋", "🗝️", "💎", "🪄", "👑"];

let currentUser = null;
let currentRoomId = null;
let currentRoom = null;
let roomListener = null;
let roomsListener = null;
let chatListener = null;
let startingGame = false;
let handlingMismatch = false;

// HTML elements
const $ = (id) => document.getElementById(id);

const homeScreen = $("homeScreen");
const waitingScreen = $("waitingScreen");
const gameScreen = $("gameScreen");
const resultScreen = $("resultScreen");

function showScreen(screen) {
  [homeScreen, waitingScreen, gameScreen, resultScreen].forEach(item => {
    item.hidden = item !== screen;
  });
}

function showMessage(message, type = "") {
  const box = $("homeMessage");
  box.textContent = message;
  box.className = "message-box " + type;
  box.hidden = false;
}

function hideMessage() {
  $("homeMessage").hidden = true;
}

function setConnection(online, message) {
  $("connectionDot").className = online ? "online" : "offline";
  $("connectionText").textContent = message;
}

function getPlayerName() {
  return $("playerName").value.trim().slice(0, 18);
}

function getPlayers(room) {
  return Object.entries(room.players || {});
}

function getOtherPlayer(room) {
  return getPlayers(room).find(([uid]) => uid !== currentUser.uid);
}

function getMyPlayer(room) {
  return room.players?.[currentUser.uid];
}

function shuffle(array) {
  const result = [...array];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

function createBoard() {
  const cards = [];

  SYMBOLS.forEach((symbol, index) => {
    cards.push(
      { id: index * 2, symbol, matched: false },
      { id: index * 2 + 1, symbol, matched: false }
    );
  });

  return shuffle(cards);
}

function cleanupListeners() {
  if (roomListener) roomListener();
  if (roomsListener) roomsListener();
  if (chatListener) chatListener();

  roomListener = null;
  roomsListener = null;
  chatListener = null;
}

function roomReference() {
  return ref(db, `rooms/${currentRoomId}`);
}

// Authentication
onAuthStateChanged(auth, async (user) => {
  if (!user) return;

  currentUser = user;
  setConnection(true, "متصل");

  loadRooms();
});

signInAnonymously(auth).catch(error => {
  console.error(error);
  setConnection(false, "خطا در ورود");
  showMessage("ورود به بازی انجام نشد. تنظیمات Firebase را بررسی کن.", "error");
});

// Public rooms
function loadRooms() {
  if (roomsListener) roomsListener();

  const roomsQuery = query(
    ref(db, "rooms"),
    orderByChild("status"),
    equalTo("waiting")
  );

  roomsListener = onValue(roomsQuery, snapshot => {
    const list = $("roomsList");
    list.replaceChildren();

    if (!snapshot.exists()) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "فعلاً اتاق آزادی وجود ندارد.";
      list.appendChild(empty);
      return;
    }

    snapshot.forEach(child => {
      const room = child.val();
      const players = getPlayers(room);

      if (players.length !== 1) return;

      const button = document.createElement("button");
      button.className = "secondary-btn";

      const host = players[0][1].name || "بازیکن";
      button.textContent = `✦ اتاق ${host} | ورود به بازی`;

      button.addEventListener("click", () => joinRoom(child.key));

      list.appendChild(button);
    });

    if (!list.children.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "فعلاً اتاق آزادی وجود ندارد.";
      list.appendChild(empty);
    }
  }, error => {
    console.error(error);
    showMessage("دریافت اتاق‌ها ناموفق بود. قوانین دیتابیس را بررسی می‌کنیم.", "error");
  });
}

// Create room
$("createRoomBtn").addEventListener("click", async () => {
  hideMessage();

  if (!currentUser) {
    showMessage("لطفاً کمی صبر کن تا اتصال برقرار شود.", "error");
    return;
  }

  const name = getPlayerName();

  if (name.length < 2) {
    showMessage("نام نمایشی باید حداقل ۲ حرف باشد.", "error");
    return;
  }

  const button = $("createRoomBtn");
  button.disabled = true;

  try {
    const newRoom = push(ref(db, "rooms"));

    const roomData = {
      status: "waiting",
      hostUid: currentUser.uid,
      createdAt: serverTimestamp(),
      players: {
        [currentUser.uid]: {
          name,
          score: 0
        }
      },
      round: 1,
      board: [],
      flipped: [],
      turn: currentUser.uid,
      chat: {}
    };

    await set(newRoom, roomData);

    currentRoomId = newRoom.key;
    listenToRoom();

    showScreen(waitingScreen);
    $("waitingRoomId").textContent = currentRoomId.slice(-7);
    $("hostName").textContent = name;

  } catch (error) {
    console.error(error);
    showMessage("ساخت اتاق انجام نشد. قوانین دیتابیس را بررسی کن.", "error");
  } finally {
    button.disabled = false;
  }
});

// Join room
async function joinRoom(roomId) {
  if (!currentUser) return;

  const name = getPlayerName();

  if (name.length < 2) {
    showMessage("اول نام نمایشی خود را وارد کن.", "error");
    return;
  }

  try {
    const target = ref(db, `rooms/${roomId}`);

    const result = await runTransaction(target, room => {
      if (!room || room.status !== "waiting") return;

      const players = room.players || {};
      const ids = Object.keys(players);

      if (ids.length >= 2 || players[currentUser.uid]) return;

      room.players[currentUser.uid] = {
        name,
        score: 0
      };

      return room;
    });

    if (!result.committed) {
      showMessage("این اتاق دیگر ظرفیت ندارد یا بازی شروع شده است.", "error");
      return;
    }

    currentRoomId = roomId;
    listenToRoom();

  } catch (error) {
    console.error(error);
    showMessage("ورود به اتاق ناموفق بود.", "error");
  }
}

// Listen to room changes
function listenToRoom() {
  cleanupListeners();

  roomListener = onValue(roomReference(), snapshot => {
    if (!snapshot.exists()) {
      currentRoom = null;
      currentRoomId = null;
      cleanupListeners();
      showScreen(homeScreen);
      showMessage("این اتاق دیگر وجود ندارد.", "error");
      return;
    }

    currentRoom = snapshot.val();

    if (!currentRoom.players?.[currentUser.uid]) {
      cleanupListeners();
      currentRoomId = null;
      showScreen(homeScreen);
      showMessage("از اتاق خارج شدی.", "error");
      return;
    }

    if (
      currentRoom.status === "waiting" &&
      currentRoom.hostUid === currentUser.uid &&
      getPlayers(currentRoom).length === 2 &&
      !startingGame
    ) {
      startGame();
    }

    if (currentRoom.status === "waiting") {
      showScreen(waitingScreen);

      const other = getOtherPlayer(currentRoom);

      if (other) {
        startGame();
      }
    }

    if (currentRoom.status === "playing") {
      showScreen(gameScreen);
      renderGame();
      listenToChat();
      handleMismatch();
    }

    if (currentRoom.status === "finished") {
      showScreen(resultScreen);
      renderResults();
    }
  }, error => {
    console.error(error);
    showMessage("اتصال به اتاق قطع شد.", "error");
  });
}

// Start game
async function startGame() {
  if (startingGame) return;

  startingGame = true;

  try {
    await runTransaction(roomReference(), room => {
      if (!room || room.status !== "waiting") return;
      if (Object.keys(room.players || {}).length !== 2) return;

      room.status = "playing";
      room.round = 1;
      room.board = createBoard();
      room.flipped = [];
      room.turn = room.hostUid;

      Object.keys(room.players).forEach(uid => {
        room.players[uid].score = 0;
      });

      return room;
    });
  } catch (error) {
    console.error(error);
  } finally {
    startingGame = false;
  }
}

// Render game
function renderGame() {
  if (!currentRoom) return;

  const room = currentRoom;
  const players = getPlayers(room);

  const first = players[0];
  const second = players[1];

  if (!first || !second) return;

  $("roundNumber").textContent = room.round;
  $("gamePlayer1Name").textContent = first[1].name;
  $("gamePlayer2Name").textContent = second[1].name;

  $("score1").textContent = first[1].score || 0;
  $("score2").textContent = second[1].score || 0;

  $("turn1").classList.toggle("active", room.turn === first[0]);
  $("turn2").classList.toggle("active", room.turn === second[0]);

  $("pairsFound").textContent = (room.board || []).filter(card => card.matched).length / 2;

  const myTurn = room.turn === currentUser.uid;

  const currentName = room.players[room.turn]?.name || "بازیکن";
  $("gameStatus").textContent = myTurn
    ? "نوبت توست! دو کارت را انتخاب کن."
    : `نوبت ${currentName} است...`;

  const board = $("gameBoard");
  board.replaceChildren();

  const flipped = room.flipped || [];

  (room.board || []).forEach((card, index) => {
    const button = document.createElement("button");
    button.className = "memory-card";

    const isVisible = card.matched || flipped.includes(index);

    if (card.matched) button.classList.add("matched");
    else if (isVisible) button.classList.add("flipped");

    button.textContent = isVisible ? card.symbol : "✧";

    button.disabled =
      !myTurn ||
      card.matched ||
      flipped.includes(index) ||
      flipped.length >= 2;

    button.addEventListener("click", () => flipCard(index));

    board.appendChild(button);
  });
}

// Flip a card
async function flipCard(index) {
  if (!currentRoom || currentRoom.status !== "playing") return;

  try {
    await runTransaction(roomReference(), room => {
      if (!room || room.status !== "playing") return;
      if (room.turn !== currentUser.uid) return;

      const card = room.board?.[index];

      if (!card || card.matched) return;

      const flipped = room.flipped || [];

      if (flipped.length >= 2 || flipped.includes(index)) return;

      room.flipped = [...flipped, index];

      if (room.flipped.length === 2) {
        const [a, b] = room.flipped;

        if (room.board[a].symbol === room.board[b].symbol) {
          room.board[a].matched = true;
          room.board[b].matched = true;

          room.players[currentUser.uid].score =
            (room.players[currentUser.uid].score || 0) + 1;

          room.flipped = [];

          const allMatched = room.board.every(item => item.matched);

          if (allMatched) {
            if (room.round >= TOTAL_ROUNDS) {
              room.status = "finished";
            } else {
              room.round++;
              room.board = createBoard();
              room.flipped = [];
            }
          }
        }
      }

      return room;
    });
  } catch (error) {
    console.error(error);
  }
}

// Hide mismatched cards and change turn
async function handleMismatch() {
  if (handlingMismatch || !currentRoom) return;

  const flipped = currentRoom.flipped || [];

  if (flipped.length !== 2) return;

  const [a, b] = flipped;

  if (currentRoom.board[a]?.symbol === currentRoom.board[b]?.symbol) return;

  handlingMismatch = true;

  setTimeout(async () => {
    try {
      await runTransaction(roomReference(), room => {
        if (!room || room.status !== "playing") return;

        const current = room.flipped || [];

        if (
          current.length !== 2 ||
          !current.includes(a) ||
          !current.includes(b)
        ) return;

        room.flipped = [];

        const players = Object.keys(room.players || {});
        const next = players.find(uid => uid !== room.turn);

        if (next) room.turn = next;

        return room;
      });
    } catch (error) {
      console.error(error);
    } finally {
      handlingMismatch = false;
    }
  }, 1200);
}

// Chat
function listenToChat() {
  if (chatListener || !currentRoomId) return;

  const chatRef = ref(db, `rooms/${currentRoomId}/chat`);

  chatListener = onValue(chatRef, snapshot => {
    const box = $("chatMessages");
    box.replaceChildren();

    if (!snapshot.exists()) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "هنوز پیامی ارسال نشده است.";
      box.appendChild(empty);
      return;
    }

    const messages = [];

    snapshot.forEach(child => {
      messages.push(child.val());
    });

    messages.sort((a, b) => (a.time || 0) - (b.time || 0));

    messages.slice(-50).forEach(message => {
      const item = document.createElement("div");

      item.className = "chat-message";

      if (message.uid === currentUser.uid) {
        item.classList.add("mine");
      }

      const name = document.createElement("strong");
      name.textContent = message.name || "بازیکن";

      const text = document.createElement("span");
      text.textContent = message.text || "";

      item.append(name, text);
      box.appendChild(item);
    });

    box.scrollTop = box.scrollHeight;
  });
}

$("chatForm").addEventListener("submit", async event => {
  event.preventDefault();

  if (!currentRoomId || !currentRoom) return;

  const input = $("chatInput");
  const text = input.value.trim();

  if (!text || text.length > 300) return;

  input.value = "";

  try {
    const chatRef = push(ref(db, `rooms/${currentRoomId}/chat`));

    await set(chatRef, {
      uid: currentUser.uid,
      name: getMyPlayer(currentRoom)?.name || "بازیکن",
      text,
      time: Date.now()
    });
  } catch (error) {
    console.error(error);
    showMessage("ارسال پیام انجام نشد.", "error");
  }
});

// Cancel waiting room
$("cancelRoomBtn").addEventListener("click", async () => {
  if (!currentRoomId) return;

  try {
    if (currentRoom?.hostUid === currentUser.uid) {
      await remove(roomReference());
    } else {
      await runTransaction(roomReference(), room => {
        if (!room) return;

        delete room.players[currentUser.uid];
        return room;
      });
    }
  } catch (error) {
    console.error(error);
  }

  cleanupListeners();
  currentRoomId = null;
  currentRoom = null;
  showScreen(homeScreen);
});

// Leave game
$("leaveGameBtn").addEventListener("click", async () => {
  if (!currentRoomId) return;

  const confirmed = confirm("آیا می‌خواهی از بازی خارج شوی؟");
  if (!confirmed) return;

  try {
    await remove(roomReference());
  } catch (error) {
    console.error(error);
  }

  cleanupListeners();
  currentRoomId = null;
  currentRoom = null;
  showScreen(homeScreen);
});

// Results
function renderResults() {
  const players = getPlayers(currentRoom);

  if (players.length !== 2) return;

  const first = players[0];
  const second = players[1];

  const score1 = first[1].score || 0;
  const score2 = second[1].score || 0;

  let winner = "بازی مساوی شد!";

  if (score1 > score2) winner = `🏆 برنده: ${first[1].name}`;
  if (score2 > score1) winner = `🏆 برنده: ${second[1].name}`;

  $("winnerText").textContent = winner;

  const scores = $("finalScores");
  scores.replaceChildren();

  [first, second].forEach(([uid, player]) => {
    const card = document.createElement("div");

    const name = document.createElement("div");
    name.textContent = player.name;

    const score = document.createElement("strong");
    score.textContent = player.score || 0;

    card.append(name, score);
    scores.appendChild(card);
  });
}

// Back to home
$("backHomeBtn").addEventListener("click", async () => {
  if (currentRoomId) {
    try {
      await remove(roomReference());
    } catch (error) {
      console.error(error);
    }
  }

  cleanupListeners();
  currentRoomId = null;
  currentRoom = null;
  showScreen(homeScreen);
});

// Refresh room list
$("refreshRoomsBtn").addEventListener("click", () => {
  loadRooms();
  hideMessage();
});

// Initial screen
showScreen(homeScreen);
