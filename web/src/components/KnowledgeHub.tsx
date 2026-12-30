import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Code2,
  FastForward,
  Lock as LockIcon,
  Play,
  PlusCircle,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { formatCountdown, formatTimestamp } from '../lib/format';

type KnowledgeTab = 'concepts' | 'functions' | 'sandbox';
type SimRole = 'owner' | 'beneficiary' | 'outsider';

interface SimExtensionReq {
  extraSeconds: number;
  requestId: number;
  pending: boolean;
}

interface SimLock {
  id: number;
  owner: string;
  beneficiary: string;
  amountEth: number;
  unlockTime: number;
  withdrawn: boolean;
  extensionRequest: SimExtensionReq;
}

interface SimLog {
  id: number;
  time: number;
  kind: 'event' | 'revert' | 'clock';
  title: string;
  detail: string;
}

const SIM_ADDRESSES: Record<SimRole, { label: string; addr: string; short: string }> = {
  owner: {
    label: 'Owner (Người gửi)',
    addr: '0x111111111111111111111111111111111111A111',
    short: '0x1111...A111',
  },
  beneficiary: {
    label: 'Beneficiary (Thụ hưởng)',
    addr: '0x222222222222222222222222222222222222B222',
    short: '0x2222...B222',
  },
  outsider: {
    label: 'Người ngoài (Test Revert)',
    addr: '0x333333333333333333333333333333333333C333',
    short: '0x3333...C333',
  },
};

const CONCEPT_SECTIONS = [
  {
    id: 'evm',
    badge: 'Nền tảng EVM',
    title: '1. Smart Contract, Biến toàn cục & Tính bất biến',
    summary:
      'Hợp đồng TimeLock vận hành trực tiếp trên máy ảo Ethereum (EVM), không có máy chủ trung gian và không thể tự ý sửa đổi sau khi deploy.',
    points: [
      'msg.sender: Địa chỉ ví đang ký và gọi hàm — dùng để phân quyền chặt chẽ giữa Owner (người tạo khóa) và Beneficiary (người thụ hưởng).',
      'msg.value: Lượng ETH (tính bằng Wei, 1 ETH = 10^18 Wei) gửi kèm vào hàm payable như createLock() và depositMore().',
      'block.timestamp: Mốc thời gian Unix (tính bằng giây) của block hiện tại, dùng để đối chiếu với unlockTime.',
      'Immutable Vault: Toàn bộ ETH được giữ trực tiếp tại address(this).balance — kể cả người deploy cũng không có quyền rút hộ.',
    ],
    code: `locks[lockCount] = Lock({
    owner: msg.sender,
    beneficiary: beneficiary,
    amount: msg.value,
    unlockTime: block.timestamp + delaySeconds,
    withdrawn: false
});`,
  },
  {
    id: 'storage',
    badge: 'Cấu trúc dữ liệu',
    title: '2. Thiết kế Struct & Mapping tối ưu truy vấn O(1)',
    summary:
      'Hợp đồng tách biệt thông tin khoản khóa (Lock), yêu cầu gia hạn (ExtensionRequest) và chỉ mục theo người dùng để quản lý đa người dùng (Multi-User).',
    points: [
      'mapping(uint256 => Lock) private locks: Tra cứu thông tin khoản khóa theo ID với độ phức tạp O(1), chi phí gas cố định dù có hàng nghìn khoản khóa.',
      'createdLocks[owner] & receivedLocks[beneficiary]: Lưu danh sách ID liên quan tới từng ví giúp giao diện hiển thị tức thì khoản đã gửi và được nhận.',
      'mapping(uint256 => ExtensionRequest) private extensionRequests: Mỗi khoản khóa chỉ giữ tối đa 1 đề xuất gia hạn đang chờ xử lý (pending = true) tại một thời điểm.',
    ],
    code: `struct Lock {
    address owner;
    address payable beneficiary;
    uint256 amount;
    uint256 unlockTime;
    bool withdrawn;
}
struct ExtensionRequest {
    uint256 extraSeconds;
    uint256 requestId;
    bool pending;
}`,
  },
  {
    id: 'cei',
    badge: 'Bảo mật Smart Contract',
    title: '3. Chuẩn Checks–Effects–Interactions (CEI) chống Reentrancy',
    summary:
      'Hàm withdraw() tuân thủ nghiêm ngặt thứ tự 3 bước CEI để ngăn chặn hoàn toàn lỗ hổng tấn công gọi đệ quy (Reentrancy Attack).',
    points: [
      'Checks (Kiểm tra): Xác thực lockId hợp lệ, đúng beneficiary, đã qua unlockTime và !item.withdrawn.',
      'Effects (Cập nhật trạng thái): Đặt item.withdrawn = true TRƯỚC KHI gửi tiền ra ngoài.',
      'Interactions (Tương tác ngoài): Gọi item.beneficiary.call{value: item.amount}(""). Nếu địa chỉ nhận là hợp đồng độc hại gọi ngược lại withdraw(), điều kiện require(!item.withdrawn) sẽ revert ngay lập tức.',
    ],
    code: `// 1. CHECKS
require(msg.sender == item.beneficiary, "Not beneficiary");
require(block.timestamp >= item.unlockTime, "Still locked");
require(!item.withdrawn, "Already withdrawn");
// 2. EFFECTS (cập nhật TRƯỚC khi gửi tiền)
item.withdrawn = true;
// 3. INTERACTIONS
(bool success, ) = item.beneficiary.call{value: item.amount}("");
require(success, "Transfer failed");`,
  },
  {
    id: 'consent',
    badge: 'Đồng thuận 2 bên (v3)',
    title: '4. Cơ chế Gia hạn Đồng thuận 2 bên & Chống duyệt nhầm requestId',
    summary:
      'Thay vì để Owner tự ý gia hạn vô hạn (gây giam tiền Beneficiary), bản v3 yêu cầu quy trình 2 bước: Owner đề xuất → Beneficiary phê duyệt hoặc từ chối.',
    points: [
      'Bảo vệ quyền lợi Beneficiary: Owner gọi requestExtension() KHÔNG làm thay đổi unlockTime ngay mà chỉ lưu vào extensionRequests[lockId].',
      'Quyền phủ quyết: Beneficiary có toàn quyền gọi approveExtension() để đồng ý gia hạn, hoặc rejectExtension() để giữ nguyên mốc mở khóa ban đầu.',
      'Vai trò requestId (Anti-Frontrunning): Mỗi đề xuất mới tăng extensionRequestCount++. Khi duyệt/từ chối/hủy đều phải khớp req.requestId == requestId — ngăn trường hợp Owner nhanh tay hủy đề xuất +60s và tạo đề xuất mới +10 năm ngay trước khi Beneficiary bấm duyệt.',
      'Chống tràn số: require(extraSeconds <= type(uint256).max - item.unlockTime, "Extension overflow") kết hợp với cơ chế kiểm tra tràn mặc định của Solidity ^0.8.20.',
    ],
    code: `require(req.pending, "No pending request");
require(req.requestId == requestId, "Request ID mismatch");
uint256 oldUnlockTime = item.unlockTime;
item.unlockTime += req.extraSeconds;
req.pending = false;
emit ExtensionApproved(lockId, requestId);
emit LockExtended(lockId, oldUnlockTime, item.unlockTime);`,
  },
  {
    id: 'events',
    badge: 'Minh bạch & Explorer',
    title: '5. Event Logs & Tham số indexed',
    summary:
      'Mọi thay đổi trạng thái đều phát ra sự kiện (8 Events) ghi bất biến vào Transaction Receipt Logs với chi phí rẻ hơn nhiều so với lưu Storage.',
    points: [
      'Từ khóa indexed (tối đa 3 tham số/event) tạo Topics giúp Etherscan, The Graph và Frontend lọc nhanh lịch sử theo lockId, owner, beneficiary hoặc requestId.',
      'Đủ dấu vết kiểm toán: LockCreated → DepositAdded → ExtensionRequested → (ExtensionApproved + LockExtended | ExtensionRejected | ExtensionCancelled) → Withdrawn.',
    ],
    code: `event ExtensionRequested(uint256 indexed lockId, uint256 indexed requestId, uint256 extraSeconds);
event ExtensionApproved(uint256 indexed lockId, uint256 indexed requestId);
event LockExtended(uint256 indexed lockId, uint256 oldUnlockTime, uint256 newUnlockTime);`,
  },
];

interface FunctionDoc {
  name: string;
  type: 'write' | 'view';
  payable?: boolean;
  caller: string;
  purpose: string;
  requires: string[];
  events: string;
}

const FUNCTION_DOCS: FunctionDoc[] = [
  {
    name: 'createLock(address payable beneficiary, uint256 delaySeconds)',
    type: 'write',
    payable: true,
    caller: 'Bất kỳ ví nào (Owner)',
    purpose: 'Tạo khoản khóa mới, nhận ETH và thiết lập unlockTime = block.timestamp + delaySeconds.',
    requires: ['msg.value > 0', 'delaySeconds > 0', 'beneficiary != address(0)', 'beneficiary != address(this)'],
    events: 'LockCreated',
  },
  {
    name: 'withdraw(uint256 lockId)',
    type: 'write',
    caller: 'Chỉ Beneficiary',
    purpose: 'Rút toàn bộ ETH của khoản khóa sau khi hết hạn theo chuẩn bảo mật CEI.',
    requires: ['lockId hợp lệ', 'msg.sender == beneficiary', 'block.timestamp >= unlockTime', '!withdrawn'],
    events: 'Withdrawn',
  },
  {
    name: 'depositMore(uint256 lockId)',
    type: 'write',
    payable: true,
    caller: 'Chỉ Owner',
    purpose: 'Nạp cộng dồn thêm ETH vào khoản khóa hiện có mà không thay đổi ID, Beneficiary hay hạn mở khóa.',
    requires: ['lockId hợp lệ', 'msg.sender == owner', '!withdrawn', 'block.timestamp < unlockTime', 'msg.value > 0'],
    events: 'DepositAdded',
  },
  {
    name: 'requestExtension(uint256 lockId, uint256 extraSeconds)',
    type: 'write',
    caller: 'Chỉ Owner',
    purpose: 'Đề xuất gia hạn thêm thời gian khóa (chưa đổi unlockTime), tạo requestId mới và bật pending = true.',
    requires: [
      'msg.sender == owner',
      '!withdrawn',
      'block.timestamp < unlockTime',
      'extraSeconds > 0',
      'Không tràn uint256',
      '!pending',
    ],
    events: 'ExtensionRequested',
  },
  {
    name: 'approveExtension(uint256 lockId, uint256 requestId)',
    type: 'write',
    caller: 'Chỉ Beneficiary',
    purpose: 'Đồng ý gia hạn theo đề xuất đang chờ: cộng extraSeconds vào unlockTime và đóng pending.',
    requires: ['msg.sender == beneficiary', '!withdrawn', 'block.timestamp < unlockTime', 'req.pending', 'khớp requestId'],
    events: 'ExtensionApproved, LockExtended',
  },
  {
    name: 'rejectExtension(uint256 lockId, uint256 requestId)',
    type: 'write',
    caller: 'Chỉ Beneficiary',
    purpose: 'Từ chối đề xuất gia hạn, đóng pending và giữ nguyên mốc unlockTime.',
    requires: ['msg.sender == beneficiary', 'req.pending', 'khớp requestId'],
    events: 'ExtensionRejected',
  },
  {
    name: 'cancelExtension(uint256 lockId, uint256 requestId)',
    type: 'write',
    caller: 'Chỉ Owner',
    purpose: 'Chủ động hủy đề xuất gia hạn đang chờ của chính mình.',
    requires: ['msg.sender == owner', 'req.pending', 'khớp requestId'],
    events: 'ExtensionCancelled',
  },
  {
    name: 'getLock(uint256 lockId)',
    type: 'view',
    caller: 'Công khai (Miễn phí Gas)',
    purpose: 'Trả về toàn bộ struct Lock (owner, beneficiary, amount, unlockTime, withdrawn).',
    requires: ['lockId hợp lệ'],
    events: 'Không phát sự kiện',
  },
  {
    name: 'getLockStatus(uint256 lockId)',
    type: 'view',
    caller: 'Công khai (Miễn phí Gas)',
    purpose: 'Trả về chuỗi trạng thái tức thời: "WITHDRAWN", "UNLOCKED" hoặc "LOCKED".',
    requires: ['lockId hợp lệ'],
    events: 'Không phát sự kiện',
  },
  {
    name: 'getExtensionRequest(uint256 lockId)',
    type: 'view',
    caller: 'Công khai (Miễn phí Gas)',
    purpose: 'Xem đề xuất gia hạn hiện tại (tự trả pending = false nếu khóa đã hết hạn hoặc đã rút).',
    requires: ['lockId hợp lệ'],
    events: 'Không phát sự kiện',
  },
  {
    name: 'remainingTime(uint256 lockId)',
    type: 'view',
    caller: 'Công khai (Miễn phí Gas)',
    purpose: 'Tính số giây còn lại đến lúc mở khóa (trả 0 nếu đã hết hạn, tránh trừ số âm).',
    requires: ['lockId hợp lệ'],
    events: 'Không phát sự kiện',
  },
  {
    name: 'getBalance(uint256 lockId)',
    type: 'view',
    caller: 'Công khai (Miễn phí Gas)',
    purpose: 'Trả về số ETH còn đang khóa của 1 khoản (0 nếu đã rút).',
    requires: ['lockId hợp lệ'],
    events: 'Không phát sự kiện',
  },
  {
    name: 'getUserLocks(address user)',
    type: 'view',
    caller: 'Công khai (Miễn phí Gas)',
    purpose: 'Trả về cặp mảng ID: (createdLocks[user], receivedLocks[user]).',
    requires: ['Không có'],
    events: 'Không phát sự kiện',
  },
  {
    name: 'getContractBalance()',
    type: 'view',
    caller: 'Công khai (Miễn phí Gas)',
    purpose: 'Trả về tổng số dư ETH thực tế (TVL) mà Smart Contract đang nắm giữ.',
    requires: ['Không có'],
    events: 'Không phát sự kiện',
  },
];

export default function KnowledgeHub() {
  const [subTab, setSubTab] = useState<KnowledgeTab>('concepts');
  const [fnFilter, setFnFilter] = useState<'all' | 'write' | 'view'>('all');

  // Offline Sandbox Simulator state (mirrors TimeLock.sol v3 rules exactly)
  const [simNow, setSimNow] = useState<number>(() => Math.floor(Date.now() / 1000));
  const [simRole, setSimRole] = useState<SimRole>('owner');
  const [simLocks, setSimLocks] = useState<SimLock[]>(() => {
    const base = Math.floor(Date.now() / 1000);
    return [
      {
        id: 1,
        owner: SIM_ADDRESSES.owner.addr,
        beneficiary: SIM_ADDRESSES.beneficiary.addr,
        amountEth: 1.5,
        unlockTime: base + 300,
        withdrawn: false,
        extensionRequest: { extraSeconds: 0, requestId: 0, pending: false },
      },
    ];
  });
  const [simReqCount, setSimReqCount] = useState<number>(0);
  const [simLogs, setSimLogs] = useState<SimLog[]>(() => [
    {
      id: 1,
      time: Math.floor(Date.now() / 1000),
      kind: 'event',
      title: 'LockCreated(lockId: 1)',
      detail: 'Khởi tạo sẵn Lock #1: 1.5 ETH khóa 300 giây (Owner → Beneficiary) để thử nghiệm ngay.',
    },
  ]);

  const [newAmount, setNewAmount] = useState<string>('0.5');
  const [newDelay, setNewDelay] = useState<string>('120');
  const [extraSecInput, setExtraSecInput] = useState<string>('300');
  const [depositEthInput, setDepositEthInput] = useState<string>('0.25');

  const currentSender = SIM_ADDRESSES[simRole].addr;

  const pushLog = (kind: SimLog['kind'], title: string, detail: string, atTime = simNow) => {
    setSimLogs((prev) => [{ id: Date.now() + Math.random(), time: atTime, kind, title, detail }, ...prev].slice(0, 30));
  };

  const resetSandbox = () => {
    const base = Math.floor(Date.now() / 1000);
    setSimNow(base);
    setSimRole('owner');
    setSimReqCount(0);
    setSimLocks([
      {
        id: 1,
        owner: SIM_ADDRESSES.owner.addr,
        beneficiary: SIM_ADDRESSES.beneficiary.addr,
        amountEth: 1.5,
        unlockTime: base + 300,
        withdrawn: false,
        extensionRequest: { extraSeconds: 0, requestId: 0, pending: false },
      },
    ]);
    setSimLogs([
      {
        id: Date.now(),
        time: base,
        kind: 'clock',
        title: 'Reset Sandbox',
        detail: 'Đã đặt lại EVM giả lập về trạng thái ban đầu với Lock #1 (1.5 ETH, 300s).',
      },
    ]);
  };

  const advanceClock = (seconds: number) => {
    const next = simNow + seconds;
    setSimNow(next);
    pushLog('clock', `block.timestamp += ${seconds}s`, `Tua nhanh thời gian khối thêm ${seconds} giây.`, next);
  };

  const simCreateLock = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(newAmount);
    const delay = Number(newDelay);
    if (!Number.isFinite(amount) || amount <= 0) {
      pushLog('revert', 'revert("No ETH")', 'createLock yêu cầu msg.value > 0.');
      return;
    }
    if (!Number.isInteger(delay) || delay <= 0) {
      pushLog('revert', 'revert("Invalid delay")', 'createLock yêu cầu delaySeconds > 0.');
      return;
    }
    const nextId = simLocks.length + 1;
    const unlockTime = simNow + delay;
    const created: SimLock = {
      id: nextId,
      owner: currentSender,
      beneficiary: SIM_ADDRESSES.beneficiary.addr,
      amountEth: amount,
      unlockTime,
      withdrawn: false,
      extensionRequest: { extraSeconds: 0, requestId: 0, pending: false },
    };
    setSimLocks((prev) => [created, ...prev]);
    pushLog(
      'event',
      `LockCreated(lockId: ${nextId})`,
      `owner=${SIM_ADDRESSES[simRole].short}, beneficiary=${SIM_ADDRESSES.beneficiary.short}, amount=${amount} ETH, delay=${delay}s`,
    );
  };

  const simDepositMore = (lock: SimLock) => {
    if (currentSender !== lock.owner) {
      pushLog('revert', 'revert("Not owner")', `depositMore(#${lock.id}) bị chặn vì bạn đang chọn vai ${SIM_ADDRESSES[simRole].label}.`);
      return;
    }
    if (lock.withdrawn) {
      pushLog('revert', 'revert("Already withdrawn")', `Lock #${lock.id} đã rút rồi.`);
      return;
    }
    if (simNow >= lock.unlockTime) {
      pushLog('revert', 'revert("Lock expired")', `Lock #${lock.id} đã hết hạn khóa nên không nạp thêm được.`);
      return;
    }
    const add = Number(depositEthInput);
    if (!Number.isFinite(add) || add <= 0) {
      pushLog('revert', 'revert("No ETH")', 'Số ETH nạp thêm phải > 0.');
      return;
    }
    const total = Number((lock.amountEth + add).toFixed(6));
    setSimLocks((prev) => prev.map((l) => (l.id === lock.id ? { ...l, amountEth: total } : l)));
    pushLog('event', `DepositAdded(lockId: ${lock.id})`, `addedAmount=${add} ETH → totalAmount=${total} ETH`);
  };

  const simRequestExtension = (lock: SimLock) => {
    if (currentSender !== lock.owner) {
      pushLog('revert', 'revert("Not owner")', `Chỉ Owner mới được gọi requestExtension(#${lock.id}).`);
      return;
    }
    if (lock.withdrawn) {
      pushLog('revert', 'revert("Already withdrawn")', `Lock #${lock.id} đã rút.`);
      return;
    }
    if (simNow >= lock.unlockTime) {
      pushLog('revert', 'revert("Lock expired")', `Lock #${lock.id} đã hết hạn khóa.`);
      return;
    }
    const extra = Number(extraSecInput);
    if (!Number.isInteger(extra) || extra <= 0) {
      pushLog('revert', 'revert("Invalid extension")', 'extraSeconds phải > 0.');
      return;
    }
    if (lock.extensionRequest.pending) {
      pushLog('revert', 'revert("Request already pending")', `Lock #${lock.id} đã có đề xuất #${lock.extensionRequest.requestId} đang chờ xử lý.`);
      return;
    }
    const nextReqId = simReqCount + 1;
    setSimReqCount(nextReqId);
    setSimLocks((prev) =>
      prev.map((l) =>
        l.id === lock.id
          ? { ...l, extensionRequest: { extraSeconds: extra, requestId: nextReqId, pending: true } }
          : l,
      ),
    );
    pushLog(
      'event',
      `ExtensionRequested(lockId: ${lock.id}, requestId: ${nextReqId})`,
      `Owner đề xuất gia hạn +${extra}s. unlockTime CHƯA đổi — hãy chuyển sang vai Beneficiary để duyệt hoặc từ chối.`,
    );
  };

  const simApproveExtension = (lock: SimLock) => {
    if (currentSender !== lock.beneficiary) {
      pushLog('revert', 'revert("Not beneficiary")', `Chỉ Beneficiary mới có quyền gọi approveExtension(#${lock.id}). Hãy chuyển vai!`);
      return;
    }
    if (lock.withdrawn) {
      pushLog('revert', 'revert("Already withdrawn")', `Lock #${lock.id} đã rút.`);
      return;
    }
    if (simNow >= lock.unlockTime) {
      pushLog('revert', 'revert("Lock expired")', `Lock #${lock.id} đã quá hạn, không thể duyệt gia hạn.`);
      return;
    }
    if (!lock.extensionRequest.pending) {
      pushLog('revert', 'revert("No pending request")', `Không có đề xuất nào đang chờ.`);
      return;
    }
    const { extraSeconds, requestId } = lock.extensionRequest;
    const oldUnlock = lock.unlockTime;
    const newUnlock = oldUnlock + extraSeconds;
    setSimLocks((prev) =>
      prev.map((l) =>
        l.id === lock.id
          ? { ...l, unlockTime: newUnlock, extensionRequest: { ...l.extensionRequest, pending: false } }
          : l,
      ),
    );
    pushLog(
      'event',
      `ExtensionApproved & LockExtended(lockId: ${lock.id}, reqId: ${requestId})`,
      `Beneficiary đã đồng ý! unlockTime tăng thêm +${extraSeconds}s (${formatTimestamp(oldUnlock)} → ${formatTimestamp(newUnlock)}).`,
    );
  };

  const simRejectExtension = (lock: SimLock) => {
    if (currentSender !== lock.beneficiary) {
      pushLog('revert', 'revert("Not beneficiary")', `Chỉ Beneficiary mới được gọi rejectExtension(#${lock.id}).`);
      return;
    }
    if (!lock.extensionRequest.pending) {
      pushLog('revert', 'revert("No pending request")', 'Không có đề xuất nào đang chờ.');
      return;
    }
    const { requestId } = lock.extensionRequest;
    setSimLocks((prev) =>
      prev.map((l) =>
        l.id === lock.id ? { ...l, extensionRequest: { ...l.extensionRequest, pending: false } } : l,
      ),
    );
    pushLog(
      'event',
      `ExtensionRejected(lockId: ${lock.id}, requestId: ${requestId})`,
      'Beneficiary đã từ chối gia hạn. Mốc unlockTime giữ nguyên.',
    );
  };

  const simCancelExtension = (lock: SimLock) => {
    if (currentSender !== lock.owner) {
      pushLog('revert', 'revert("Not owner")', `Chỉ Owner mới được hủy đề xuất gia hạn của mình.`);
      return;
    }
    if (!lock.extensionRequest.pending) {
      pushLog('revert', 'revert("No pending request")', 'Không có đề xuất nào đang chờ.');
      return;
    }
    const { requestId } = lock.extensionRequest;
    setSimLocks((prev) =>
      prev.map((l) =>
        l.id === lock.id ? { ...l, extensionRequest: { ...l.extensionRequest, pending: false } } : l,
      ),
    );
    pushLog(
      'event',
      `ExtensionCancelled(lockId: ${lock.id}, requestId: ${requestId})`,
      'Owner đã hủy đề xuất gia hạn đang chờ.',
    );
  };

  const simWithdraw = (lock: SimLock) => {
    if (currentSender !== lock.beneficiary) {
      pushLog('revert', 'revert("Not beneficiary")', `withdraw(#${lock.id}) bị chặn: chỉ Beneficiary mới có quyền rút.`);
      return;
    }
    if (simNow < lock.unlockTime) {
      pushLog(
        'revert',
        'revert("Still locked")',
        `Còn ${lock.unlockTime - simNow}s nữa mới đến hạn. Hãy dùng nút "Tua nhanh thời gian" để thử rút!`,
      );
      return;
    }
    if (lock.withdrawn) {
      pushLog('revert', 'revert("Already withdrawn")', `Lock #${lock.id} đã rút trước đó (CEI ngăn rút lần 2).`);
      return;
    }
    setSimLocks((prev) =>
      prev.map((l) =>
        l.id === lock.id
          ? { ...l, withdrawn: true, extensionRequest: { ...l.extensionRequest, pending: false } }
          : l,
      ),
    );
    pushLog(
      'event',
      `Withdrawn(lockId: ${lock.id})`,
      `CEI OK: withdrawn=true → đã chuyển ${lock.amountEth} ETH về ví Beneficiary.`,
    );
  };

  const totalSimTvl = simLocks.reduce((acc, l) => (l.withdrawn ? acc : acc + l.amountEth), 0);
  const filteredFunctions = FUNCTION_DOCS.filter((f) => fnFilter === 'all' || f.type === fnFilter);

  return (
    <div className="mt-6 space-y-6">
      {/* Banner */}
      <section className="rounded-2xl border border-indigo-500/30 bg-gradient-to-r from-slate-900 via-slate-900 to-indigo-950/70 p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/15 px-3 py-1 text-[11px] font-semibold text-indigo-300 ring-1 ring-indigo-500/30">
              <BookOpen className="h-3.5 w-3.5" />
              CHẾ ĐỘ OFFLINE • KHÔNG CẦN METAMASK HAY GAS
            </div>
            <h2 className="mt-2 text-lg font-bold text-white">
              Giải thích Kiến thức Blockchain &amp; Mô phỏng TimeLock v3
            </h2>
            <p className="mt-1 text-xs text-slate-300">
              Tìm hiểu nguyên lý Smart Contract, cơ chế CEI chống Reentrancy, đồng thuận gia hạn 2 bên và chạy thử toàn bộ 14 hàm ngay trên trình duyệt.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSubTab('concepts')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                subTab === 'concepts'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Kiến thức cốt lõi
            </button>
            <button
              type="button"
              onClick={() => setSubTab('functions')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                subTab === 'functions'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              Tra cứu 14 hàm
            </button>
            <button
              type="button"
              onClick={() => setSubTab('sandbox')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                subTab === 'sandbox'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
              }`}
            >
              <Play className="h-3.5 w-3.5" />
              Mô phỏng Offline
            </button>
          </div>
        </div>
      </section>

      {/* TAB 1: CONCEPTS */}
      {subTab === 'concepts' && (
        <div className="space-y-5">
          {/* Lifecycle Visual Flow */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <h3 className="text-sm font-bold text-white">Vòng đời trạng thái của một khoản khóa (getLockStatus)</h3>
            <div className="mt-4 grid gap-3 md:grid-cols-5 md:items-center">
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                  <LockIcon className="h-4 w-4" /> 1. LOCKED
                </div>
                <p className="mt-1.5 text-[11px] text-slate-300">
                  Tạo bởi <code className="text-amber-200">createLock()</code>. Owner có thể{' '}
                  <code className="text-amber-200">depositMore()</code> hoặc đề xuất{' '}
                  <code className="text-amber-200">requestExtension()</code>.
                </p>
              </div>

              <div className="flex justify-center text-slate-500">
                <ArrowRight className="h-5 w-5 rotate-90 md:rotate-0" />
              </div>

              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-300">
                  <UserCheck className="h-4 w-4" /> Đồng thuận gia hạn
                </div>
                <p className="mt-1.5 text-[11px] text-slate-300">
                  Nếu có đề xuất <code className="text-cyan-200">pending</code>: Beneficiary duyệt (
                  <code className="text-cyan-200">approveExtension</code>) hoặc từ chối (
                  <code className="text-cyan-200">rejectExtension</code>).
                </p>
              </div>

              <div className="flex justify-center text-slate-500">
                <ArrowRight className="h-5 w-5 rotate-90 md:rotate-0" />
              </div>

              <div className="space-y-2">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                    <Unlock className="h-4 w-4" /> 2. UNLOCKED
                  </div>
                  <p className="mt-1 text-[11px] text-slate-300">
                    Khi <code className="text-emerald-200">block.timestamp &gt;= unlockTime</code>.
                  </p>
                </div>
                <div className="rounded-xl border border-slate-700 bg-slate-800/80 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <CheckCircle2 className="h-4 w-4 text-slate-400" /> 3. WITHDRAWN
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Beneficiary gọi <code className="text-slate-200">withdraw()</code> nhận ETH.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Concept Cards */}
          <div className="grid gap-4 lg:grid-cols-2">
            {CONCEPT_SECTIONS.map((sec) => (
              <article
                key={sec.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
              >
                <div>
                  <span className="inline-block rounded-md bg-cyan-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-300">
                    {sec.badge}
                  </span>
                  <h3 className="mt-2.5 text-sm font-bold text-white">{sec.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{sec.summary}</p>
                  <ul className="mt-3 space-y-1.5 text-xs text-slate-400">
                    {sec.points.map((pt, idx) => (
                      <li key={idx} className="flex gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-400" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <pre className="mt-4 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-cyan-200">
                  <code>{sec.code}</code>
                </pre>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: FUNCTION REFERENCE */}
      {subTab === 'functions' && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-bold text-white">Từ điển 14 hàm trong TimeLock_MultiUser.sol</h3>
              <p className="text-xs text-slate-400">
                Phân loại hàm Ghi (thay đổi state, ký ví, tốn gas) và hàm Đọc (view, miễn phí gas).
              </p>
            </div>
            <div className="flex gap-1.5">
              {(['all', 'write', 'view'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFnFilter(f)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    fnFilter === f
                      ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {f === 'all' ? 'Tất cả (14)' : f === 'write' ? 'Hàm Ghi (7)' : 'Hàm Đọc (7)'}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {filteredFunctions.map((fn) => (
              <div key={fn.name} className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                      fn.type === 'write'
                        ? 'bg-blue-500/20 text-blue-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {fn.type === 'write' ? 'WRITE • TỐN GAS' : 'VIEW • MIỄN PHÍ'}
                  </span>
                  {fn.payable && (
                    <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                      PAYABLE
                    </span>
                  )}
                  <span className="text-[11px] text-slate-400">Quyền: {fn.caller}</span>
                </div>

                <div className="mt-2 font-mono text-xs font-bold text-cyan-300 break-all">{fn.name}</div>
                <p className="mt-1.5 text-xs text-slate-300">{fn.purpose}</p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {fn.requires.map((req, idx) => (
                    <span
                      key={idx}
                      className="rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 font-mono text-[10.5px] text-slate-300"
                    >
                      require: {req}
                    </span>
                  ))}
                </div>

                <div className="mt-2.5 text-[11px] text-slate-400">
                  Sự kiện phát ra: <span className="font-mono text-amber-300">{fn.events}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 3: INTERACTIVE OFFLINE SANDBOX */}
      {subTab === 'sandbox' && (
        <div className="space-y-5">
          {/* Simulator Controls Bar */}
          <section className="rounded-2xl border border-emerald-500/30 bg-slate-900/80 p-4">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              {/* Role Switcher */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Vai trò ví đang gọi (msg.sender)
                </div>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {(['owner', 'beneficiary', 'outsider'] as SimRole[]).map((role) => (
                    <button
                      key={role}
                      type="button"
                      onClick={() => setSimRole(role)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        simRole === role
                          ? role === 'owner'
                            ? 'bg-cyan-500 text-slate-950'
                            : role === 'beneficiary'
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-rose-500 text-white'
                          : 'border border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {SIM_ADDRESSES[role].label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Virtual EVM Clock */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Đồng hồ khối giả lập (block.timestamp = {simNow})
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-lg bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-cyan-300">
                    {formatTimestamp(simNow)}
                  </span>
                  <button
                    type="button"
                    onClick={() => advanceClock(60)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
                  >
                    <FastForward className="h-3.5 w-3.5 text-amber-400" /> +60s
                  </button>
                  <button
                    type="button"
                    onClick={() => advanceClock(300)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
                  >
                    <FastForward className="h-3.5 w-3.5 text-amber-400" /> +5p
                  </button>
                  <button
                    type="button"
                    onClick={() => advanceClock(3600)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
                  >
                    <FastForward className="h-3.5 w-3.5 text-amber-400" /> +1h
                  </button>
                  <button
                    type="button"
                    onClick={resetSandbox}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-500 hover:text-white"
                    title="Reset trạng thái mô phỏng"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reset
                  </button>
                </div>
              </div>
            </div>
          </section>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left: Create Lock & Params */}
            <div className="space-y-4 lg:col-span-5">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>TVL Hợp đồng giả lập</span>
                  <span className="font-mono text-base font-bold text-white">{totalSimTvl.toFixed(4)} ETH</span>
                </div>
              </div>

              <form onSubmit={simCreateLock} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
                <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                  <LockIcon className="h-4 w-4 text-cyan-400" />
                  Tạo khóa thử nghiệm (createLock)
                </h3>
                <div className="text-[11px] text-slate-400">
                  Người gửi: <span className="font-mono text-cyan-300">{SIM_ADDRESSES[simRole].short}</span> → Thụ hưởng:{' '}
                  <span className="font-mono text-emerald-300">{SIM_ADDRESSES.beneficiary.short}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] text-slate-400">Số lượng (ETH)</label>
                    <input
                      type="text"
                      value={newAmount}
                      onChange={(e) => setNewAmount(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Thời gian khóa (giây)</label>
                    <input
                      type="number"
                      value={newDelay}
                      onChange={(e) => setNewDelay(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-cyan-500 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400"
                >
                  Chạy createLock()
                </button>
              </form>

              {/* Quick Params for Deposit / Extend */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2.5">
                <div className="text-xs font-semibold text-white">Tham số thử nghiệm cho thẻ Lock bên phải</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] text-slate-400">Gia hạn thêm (giây)</label>
                    <input
                      type="number"
                      value={extraSecInput}
                      onChange={(e) => setExtraSecInput(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Nạp thêm (ETH)</label>
                    <input
                      type="text"
                      value={depositEthInput}
                      onChange={(e) => setDepositEthInput(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Event & Revert Console */}
              <div className="rounded-2xl border border-slate-800 bg-slate-950 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
                  <Terminal className="h-4 w-4 text-cyan-400" />
                  Nhật ký Event &amp; Kiểm tra require()
                </div>
                <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
                  {simLogs.map((log) => (
                    <div
                      key={log.id}
                      className={`rounded-lg border p-2.5 text-[11px] ${
                        log.kind === 'revert'
                          ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                          : log.kind === 'clock'
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                            : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono font-bold">
                        <span className="inline-flex items-center gap-1">
                          {log.kind === 'revert' ? (
                            <ShieldAlert className="h-3.5 w-3.5" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5" />
                          )}
                          {log.title}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-300">{log.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right: Simulated Locks */}
            <div className="space-y-3 lg:col-span-7">
              {simLocks.map((lock) => {
                const remaining = Math.max(0, lock.unlockTime - simNow);
                const status = lock.withdrawn ? 'WITHDRAWN' : remaining === 0 ? 'UNLOCKED' : 'LOCKED';
                const effectivePending = lock.extensionRequest.pending && status === 'LOCKED';

                return (
                  <div key={lock.id} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-cyan-300">
                          Lock #{lock.id}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            status === 'WITHDRAWN'
                              ? 'bg-slate-800 text-slate-400'
                              : status === 'UNLOCKED'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          <Clock className="h-3 w-3" />
                          {status} {status === 'LOCKED' ? `• ${formatCountdown(remaining)}` : ''}
                        </span>
                      </div>
                      <div className="font-mono text-lg font-bold text-white">{lock.amountEth} ETH</div>
                    </div>

                    <div className="text-xs text-slate-400">
                      Mở khóa lúc: <span className="text-slate-200">{formatTimestamp(lock.unlockTime)}</span>
                    </div>

                    {effectivePending && (
                      <div className="rounded-xl border border-indigo-500/40 bg-indigo-500/10 p-3 text-xs">
                        <div className="flex items-center gap-1.5 font-semibold text-indigo-200">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
                          Đề xuất gia hạn #{lock.extensionRequest.requestId}: +{lock.extensionRequest.extraSeconds}s (Đang chờ Beneficiary)
                        </div>
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => simApproveExtension(lock)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> approveExtension()
                          </button>
                          <button
                            type="button"
                            onClick={() => simRejectExtension(lock)}
                            className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/30"
                          >
                            <XCircle className="h-3.5 w-3.5" /> rejectExtension()
                          </button>
                          <button
                            type="button"
                            onClick={() => simCancelExtension(lock)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500"
                          >
                            cancelExtension()
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Direct Action Buttons (always clickable so user can also test require() reverts!) */}
                    <div className="flex flex-wrap gap-2 border-t border-slate-800 pt-3">
                      <button
                        type="button"
                        onClick={() => simRequestExtension(lock)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:border-cyan-500/50"
                      >
                        <CalendarPlus className="h-3.5 w-3.5" /> requestExtension(+{extraSecInput}s)
                      </button>
                      <button
                        type="button"
                        onClick={() => simDepositMore(lock)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:border-cyan-500/50"
                      >
                        <PlusCircle className="h-3.5 w-3.5" /> depositMore(+{depositEthInput} ETH)
                      </button>
                      <button
                        type="button"
                        onClick={() => simWithdraw(lock)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30"
                      >
                        <Unlock className="h-3.5 w-3.5" /> withdraw()
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
