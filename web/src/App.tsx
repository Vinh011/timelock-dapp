import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createPublicClient,
  createWalletClient,
  custom,
  getAddress,
  http,
  isAddress,
  parseEther,
  toHex,
  type Address,
  type Hash,
} from 'viem';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Layers,
  Lock as LockIcon,
  PlusCircle,
  RefreshCw,
  Rocket,
  Search,
  Settings,
  ShieldCheck,
  Unlock,
  Wallet,
  XCircle,
} from 'lucide-react';
import KnowledgeHub from './components/KnowledgeHub';
import { TIMELOCK_ABI, TIMELOCK_BYTECODE } from './contracts/TimeLock';
import {
  getDefaultNetwork,
  getRpcUrl,
  SUPPORTED_NETWORKS,
  type NetworkConfig,
} from './lib/chains';
import {
  extractErrorMessage,
  formatCountdown,
  formatTimestamp,
  formatTokenAmount,
  shortAddress,
} from './lib/format';

interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

interface ExtensionRequestState {
  extraSeconds: bigint;
  requestId: bigint;
  pending: boolean;
}

interface LockItem {
  id: bigint;
  owner: Address;
  beneficiary: Address;
  amount: bigint;
  unlockTime: bigint;
  withdrawn: boolean;
  onChainStatus?: string;
  extensionRequest?: ExtensionRequestState;
}

const DELAY_PRESETS = [
  { label: '1 phút', seconds: 60 },
  { label: '5 phút', seconds: 300 },
  { label: '1 giờ', seconds: 3600 },
  { label: '1 ngày', seconds: 86400 },
  { label: '7 ngày', seconds: 604800 },
  { label: '30 ngày', seconds: 2592000 },
];

const EXTEND_PRESETS = [
  { label: '+1p', seconds: 60 },
  { label: '+5p', seconds: 300 },
  { label: '+1h', seconds: 3600 },
  { label: '+1 ngày', seconds: 86400 },
];

function storageKeyForChain(chainId: number): string {
  return `timelock_contract_${chainId}`;
}

function getInitialContractAddress(net: NetworkConfig): string {
  const saved = localStorage.getItem(storageKeyForChain(net.id));
  if (saved && isAddress(saved)) return getAddress(saved);

  const envChainId = Number(import.meta.env.VITE_CHAIN_ID || 0);
  const envAddr = (import.meta.env.VITE_CONTRACT_ADDRESS || '').trim();
  if (envAddr && isAddress(envAddr) && (!envChainId || envChainId === net.id)) {
    return getAddress(envAddr);
  }
  return '';
}

export default function App() {
  const [appMode, setAppMode] = useState<'dapp' | 'knowledge'>('dapp');

  const [network, setNetwork] = useState<NetworkConfig>(() => getDefaultNetwork());
  const [contractAddress, setContractAddress] = useState<string>(() =>
    getInitialContractAddress(getDefaultNetwork()),
  );
  const [addressDraft, setAddressDraft] = useState<string>(() =>
    getInitialContractAddress(getDefaultNetwork()),
  );
  const [showSetup, setShowSetup] = useState<boolean>(false);

  const [account, setAccount] = useState<Address | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletBalance, setWalletBalance] = useState<bigint>(0n);

  const [contractBalance, setContractBalance] = useState<bigint>(0n);
  const [lockCount, setLockCount] = useState<bigint>(0n);
  const [contractHasCode, setContractHasCode] = useState<boolean | null>(null);

  const [receivedLocks, setReceivedLocks] = useState<LockItem[]>([]);
  const [createdLocks, setCreatedLocks] = useState<LockItem[]>([]);
  const [activeTab, setActiveTab] = useState<'received' | 'created' | 'lookup'>('received');

  const [beneficiaryInput, setBeneficiaryInput] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('0.001');
  const [delaySecondsInput, setDelaySecondsInput] = useState<string>('300');

  const [lookupIdInput, setLookupIdInput] = useState<string>('1');
  const [lookupResult, setLookupResult] = useState<LockItem | null>(null);
  const [lookupError, setLookupError] = useState<string>('');

  // Per-lock inline inputs for requestExtension & depositMore
  const [expandedLockAction, setExpandedLockAction] = useState<{
    id: string;
    mode: 'extend' | 'deposit';
  } | null>(null);
  const [extendSecondsMap, setExtendSecondsMap] = useState<Record<string, string>>({});
  const [depositAmountMap, setDepositAmountMap] = useState<Record<string, string>>({});

  const [loadingData, setLoadingData] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string>('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err' | 'info'; text: string; tx?: Hash } | null>(
    null,
  );
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  const symbol = network.chain.nativeCurrency.symbol;

  const publicClient = useMemo(
    () =>
      createPublicClient({
        chain: network.chain,
        transport: http(getRpcUrl(network)),
      }),
    [network],
  );

  // Live 1-second ticker for countdowns
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Load saved/env address whenever network changes
  useEffect(() => {
    const addr = getInitialContractAddress(network);
    setContractAddress(addr);
    setAddressDraft(addr);
    setLookupResult(null);
    setLookupError('');
    setExpandedLockAction(null);
  }, [network]);

  // Listen to injected wallet changes
  useEffect(() => {
    const eth = window.ethereum;
    if (!eth) return;

    const syncWallet = async () => {
      try {
        const accounts = (await eth.request({ method: 'eth_accounts' })) as string[];
        const chainHex = (await eth.request({ method: 'eth_chainId' })) as string;
        setAccount(accounts[0] && isAddress(accounts[0]) ? getAddress(accounts[0]) : null);
        setWalletChainId(chainHex ? parseInt(chainHex, 16) : null);
      } catch {
        // ignore silent startup check
      }
    };

    syncWallet();

    const onAccountsChanged = (accs: unknown) => {
      const list = Array.isArray(accs) ? (accs as string[]) : [];
      setAccount(list[0] && isAddress(list[0]) ? getAddress(list[0]) : null);
    };
    const onChainChanged = (hex: unknown) => {
      if (typeof hex === 'string') setWalletChainId(parseInt(hex, 16));
    };

    eth.on?.('accountsChanged', onAccountsChanged);
    eth.on?.('chainChanged', onChainChanged);
    return () => {
      eth.removeListener?.('accountsChanged', onAccountsChanged);
      eth.removeListener?.('chainChanged', onChainChanged);
    };
  }, []);

  const ensureWalletOnNetwork = useCallback(async () => {
    const eth = window.ethereum;
    if (!eth) throw new Error('Không tìm thấy ví trình duyệt (MetaMask / Rabby).');

    const chainHex = toHex(network.id);
    try {
      await eth.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: chainHex }],
      });
    } catch (err: unknown) {
      const code = (err as { code?: number })?.code;
      if (code === 4902) {
        await eth.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: chainHex,
              chainName: network.label,
              nativeCurrency: network.chain.nativeCurrency,
              rpcUrls: [getRpcUrl(network)],
              blockExplorerUrls: [network.explorerUrl],
            },
          ],
        });
      } else {
        throw err;
      }
    }
    setWalletChainId(network.id);
  }, [network]);

  const connectWallet = async () => {
    const eth = window.ethereum;
    if (!eth) {
      setStatusMsg({
        type: 'err',
        text: 'Chưa cài MetaMask/Rabby? Bạn có thể chuyển sang tab "Kiến thức & Mô phỏng (Offline)" để dùng thử không cần ví.',
      });
      return;
    }
    try {
      setBusyAction('connect');
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      if (accounts[0] && isAddress(accounts[0])) {
        setAccount(getAddress(accounts[0]));
      }
      await ensureWalletOnNetwork();
      setStatusMsg(null);
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
    }
  };

  const fetchLockDetails = useCallback(
    async (addr: Address, ids: readonly bigint[]): Promise<LockItem[]> => {
      if (!ids.length) return [];
      const items = await Promise.all(
        ids.map(async (id) => {
          const [data, statusResult, extReqResult] = await Promise.all([
            publicClient.readContract({
              address: addr,
              abi: TIMELOCK_ABI,
              functionName: 'getLock',
              args: [id],
            }),
            publicClient
              .readContract({
                address: addr,
                abi: TIMELOCK_ABI,
                functionName: 'getLockStatus',
                args: [id],
              })
              .catch(() => undefined),
            publicClient
              .readContract({
                address: addr,
                abi: TIMELOCK_ABI,
                functionName: 'getExtensionRequest',
                args: [id],
              })
              .catch(() => undefined),
          ]);
          return {
            id,
            owner: data.owner,
            beneficiary: data.beneficiary,
            amount: data.amount,
            unlockTime: data.unlockTime,
            withdrawn: data.withdrawn,
            onChainStatus: statusResult,
            extensionRequest: extReqResult
              ? {
                  extraSeconds: extReqResult[0],
                  requestId: extReqResult[1],
                  pending: extReqResult[2],
                }
              : undefined,
          };
        }),
      );
      return items.sort((a, b) => Number(b.id - a.id));
    },
    [publicClient],
  );

  const refreshChainData = useCallback(async () => {
    setLoadingData(true);
    try {
      if (account) {
        const bal = await publicClient.getBalance({ address: account });
        setWalletBalance(bal);
      } else {
        setWalletBalance(0n);
      }

      if (!contractAddress || !isAddress(contractAddress)) {
        setContractHasCode(null);
        setContractBalance(0n);
        setLockCount(0n);
        setReceivedLocks([]);
        setCreatedLocks([]);
        return;
      }

      const validAddr = getAddress(contractAddress);
      const code = await publicClient.getCode({ address: validAddr });
      if (!code || code === '0x') {
        setContractHasCode(false);
        setContractBalance(0n);
        setLockCount(0n);
        setReceivedLocks([]);
        setCreatedLocks([]);
        return;
      }

      setContractHasCode(true);

      const [cBal, count] = await Promise.all([
        publicClient.readContract({
          address: validAddr,
          abi: TIMELOCK_ABI,
          functionName: 'getContractBalance',
        }),
        publicClient.readContract({
          address: validAddr,
          abi: TIMELOCK_ABI,
          functionName: 'lockCount',
        }),
      ]);

      setContractBalance(cBal);
      setLockCount(count);

      if (account) {
        const [createdIds, receivedIds] = await publicClient.readContract({
          address: validAddr,
          abi: TIMELOCK_ABI,
          functionName: 'getUserLocks',
          args: [account],
        });
        const [created, received] = await Promise.all([
          fetchLockDetails(validAddr, createdIds),
          fetchLockDetails(validAddr, receivedIds),
        ]);
        setCreatedLocks(created);
        setReceivedLocks(received);
      } else {
        setCreatedLocks([]);
        setReceivedLocks([]);
      }
    } catch (err) {
      setStatusMsg({ type: 'err', text: `Không đọc được RPC: ${extractErrorMessage(err)}` });
    } finally {
      setLoadingData(false);
    }
  }, [account, contractAddress, fetchLockDetails, publicClient]);

  useEffect(() => {
    if (appMode === 'dapp') {
      refreshChainData();
    }
  }, [appMode, refreshChainData]);

  const handleSaveContractAddress = () => {
    const trimmed = addressDraft.trim();
    if (!isAddress(trimmed)) {
      setStatusMsg({ type: 'err', text: 'Địa chỉ contract không hợp lệ (phải là 0x + 40 ký tự hex).' });
      return;
    }
    const normalized = getAddress(trimmed);
    localStorage.setItem(storageKeyForChain(network.id), normalized);
    setContractAddress(normalized);
    setAddressDraft(normalized);
    setShowSetup(false);
    setStatusMsg({ type: 'ok', text: `Đã liên kết contract ${shortAddress(normalized)} trên ${network.label}.` });
  };

  const handleDeployFromWallet = async () => {
    if (!window.ethereum || !account) {
      await connectWallet();
      return;
    }
    try {
      setBusyAction('deploy');
      setStatusMsg({ type: 'info', text: 'Đang mở ví để ký giao dịch deploy TimeLock v3...' });
      await ensureWalletOnNetwork();

      const walletClient = createWalletClient({
        account,
        chain: network.chain,
        transport: custom(window.ethereum),
      });

      const hash = await walletClient.deployContract({
        abi: TIMELOCK_ABI,
        bytecode: TIMELOCK_BYTECODE,
        args: [],
      });

      setStatusMsg({ type: 'info', text: 'Đang chờ block xác nhận deploy...', tx: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });

      if (receipt.status !== 'success' || !receipt.contractAddress) {
        throw new Error('Giao dịch deploy bị revert.');
      }

      const deployed = getAddress(receipt.contractAddress);
      localStorage.setItem(storageKeyForChain(network.id), deployed);
      setContractAddress(deployed);
      setAddressDraft(deployed);
      setShowSetup(false);
      setStatusMsg({
        type: 'ok',
        text: `Deploy TimeLock v3 thành công! Contract: ${deployed}. Copy địa chỉ này vào Vercel Env (VITE_CONTRACT_ADDRESS).`,
        tx: hash,
      });
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
    }
  };

  const refreshLookupIfMatches = async (lockId: bigint) => {
    if (lookupResult && lookupResult.id === lockId && contractAddress && isAddress(contractAddress)) {
      const updated = await fetchLockDetails(getAddress(contractAddress), [lockId]);
      setLookupResult(updated[0] ?? null);
    }
  };

  const handleCreateLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.ethereum || !account) {
      setStatusMsg({ type: 'err', text: 'Kết nối ví trước khi tạo khoản khóa.' });
      return;
    }
    if (!contractAddress || !isAddress(contractAddress) || contractHasCode === false) {
      setStatusMsg({ type: 'err', text: 'Chưa có contract hợp lệ trên mạng này. Hãy nhập địa chỉ hoặc Deploy.' });
      return;
    }
    const targetAddr = beneficiaryInput.trim();
    if (!isAddress(targetAddr)) {
      setStatusMsg({ type: 'err', text: 'Địa chỉ người thụ hưởng (beneficiary) không hợp lệ.' });
      return;
    }
    const delayNum = Number(delaySecondsInput);
    if (!Number.isInteger(delayNum) || delayNum <= 0) {
      setStatusMsg({ type: 'err', text: 'Thời gian khóa phải là số nguyên dương (giây).' });
      return;
    }

    let valueWei: bigint;
    try {
      valueWei = parseEther(amountInput.trim());
      if (valueWei <= 0n) throw new Error('Số tiền phải lớn hơn 0.');
    } catch {
      setStatusMsg({ type: 'err', text: `Số lượng ${symbol} không hợp lệ.` });
      return;
    }

    try {
      setBusyAction('create');
      await ensureWalletOnNetwork();
      const walletClient = createWalletClient({
        account,
        chain: network.chain,
        transport: custom(window.ethereum),
      });

      setStatusMsg({ type: 'info', text: 'Đang chờ xác nhận ký giao dịch createLock...' });
      const hash = await walletClient.writeContract({
        address: getAddress(contractAddress),
        abi: TIMELOCK_ABI,
        functionName: 'createLock',
        args: [getAddress(targetAddr), BigInt(delayNum)],
        value: valueWei,
      });

      setStatusMsg({ type: 'info', text: 'Đã gửi giao dịch, đang chờ xác nhận on-chain...', tx: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error('createLock bị revert.');

      setStatusMsg({ type: 'ok', text: `Tạo khoản khóa ${amountInput} ${symbol} thành công!`, tx: hash });
      await refreshChainData();
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
    }
  };

  const handleWithdraw = async (lockId: bigint) => {
    if (!window.ethereum || !account || !contractAddress || !isAddress(contractAddress)) return;
    try {
      setBusyAction(`withdraw-${lockId.toString()}`);
      await ensureWalletOnNetwork();
      const walletClient = createWalletClient({
        account,
        chain: network.chain,
        transport: custom(window.ethereum),
      });

      setStatusMsg({ type: 'info', text: `Đang ký giao dịch rút Lock #${lockId.toString()}...` });
      const hash = await walletClient.writeContract({
        address: getAddress(contractAddress),
        abi: TIMELOCK_ABI,
        functionName: 'withdraw',
        args: [lockId],
      });

      setStatusMsg({ type: 'info', text: 'Đang chờ xác nhận rút tiền...', tx: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error('withdraw bị revert.');

      setStatusMsg({ type: 'ok', text: `Rút thành công Lock #${lockId.toString()}!`, tx: hash });
      await refreshChainData();
      await refreshLookupIfMatches(lockId);
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
    }
  };

  const handleRequestExtension = async (lockId: bigint) => {
    if (!window.ethereum || !account || !contractAddress || !isAddress(contractAddress)) return;
    const key = lockId.toString();
    const extraNum = Number(extendSecondsMap[key] ?? '300');
    if (!Number.isInteger(extraNum) || extraNum <= 0) {
      setStatusMsg({ type: 'err', text: 'Số giây đề xuất gia hạn phải là số nguyên dương.' });
      return;
    }

    try {
      setBusyAction(`request-ext-${key}`);
      await ensureWalletOnNetwork();
      const walletClient = createWalletClient({
        account,
        chain: network.chain,
        transport: custom(window.ethereum),
      });

      setStatusMsg({ type: 'info', text: `Đang gửi đề xuất gia hạn Lock #${key} (+${extraNum}s)...` });
      const hash = await walletClient.writeContract({
        address: getAddress(contractAddress),
        abi: TIMELOCK_ABI,
        functionName: 'requestExtension',
        args: [lockId, BigInt(extraNum)],
      });

      setStatusMsg({ type: 'info', text: 'Đang chờ xác nhận đề xuất gia hạn...', tx: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error('requestExtension bị revert.');

      setExpandedLockAction(null);
      setStatusMsg({
        type: 'ok',
        text: `Đã gửi đề xuất gia hạn Lock #${key} (+${extraNum}s). Đang chờ Beneficiary phê duyệt.`,
        tx: hash,
      });
      await refreshChainData();
      await refreshLookupIfMatches(lockId);
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
    }
  };

  const handleExtensionDecision = async (
    action: 'approveExtension' | 'rejectExtension' | 'cancelExtension',
    lockId: bigint,
    requestId: bigint,
  ) => {
    if (!window.ethereum || !account || !contractAddress || !isAddress(contractAddress)) return;
    const key = lockId.toString();
    const labelMap = {
      approveExtension: 'duyệt gia hạn',
      rejectExtension: 'từ chối gia hạn',
      cancelExtension: 'hủy đề xuất gia hạn',
    };

    try {
      setBusyAction(`${action}-${key}`);
      await ensureWalletOnNetwork();
      const walletClient = createWalletClient({
        account,
        chain: network.chain,
        transport: custom(window.ethereum),
      });

      setStatusMsg({
        type: 'info',
        text: `Đang ký giao dịch ${labelMap[action]} (Lock #${key}, Request #${requestId.toString()})...`,
      });

      const hash = await walletClient.writeContract({
        address: getAddress(contractAddress),
        abi: TIMELOCK_ABI,
        functionName: action,
        args: [lockId, requestId],
      });

      setStatusMsg({ type: 'info', text: 'Đang chờ xác nhận on-chain...', tx: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error(`${action} bị revert.`);

      setStatusMsg({
        type: 'ok',
        text: `Đã ${labelMap[action]} thành công cho Lock #${key} (Request #${requestId.toString()}).`,
        tx: hash,
      });
      await refreshChainData();
      await refreshLookupIfMatches(lockId);
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
    }
  };

  const handleDepositMore = async (lockId: bigint) => {
    if (!window.ethereum || !account || !contractAddress || !isAddress(contractAddress)) return;
    const key = lockId.toString();
    const rawAmount = (depositAmountMap[key] ?? '0.001').trim();

    let valueWei: bigint;
    try {
      valueWei = parseEther(rawAmount);
      if (valueWei <= 0n) throw new Error('Số tiền phải lớn hơn 0.');
    } catch {
      setStatusMsg({ type: 'err', text: `Số lượng ${symbol} nạp thêm không hợp lệ.` });
      return;
    }

    try {
      setBusyAction(`deposit-${key}`);
      await ensureWalletOnNetwork();
      const walletClient = createWalletClient({
        account,
        chain: network.chain,
        transport: custom(window.ethereum),
      });

      setStatusMsg({ type: 'info', text: `Đang ký nạp thêm ${rawAmount} ${symbol} vào Lock #${key}...` });
      const hash = await walletClient.writeContract({
        address: getAddress(contractAddress),
        abi: TIMELOCK_ABI,
        functionName: 'depositMore',
        args: [lockId],
        value: valueWei,
      });

      setStatusMsg({ type: 'info', text: 'Đang chờ xác nhận nạp thêm on-chain...', tx: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error('depositMore bị revert.');

      setExpandedLockAction(null);
      setStatusMsg({ type: 'ok', text: `Nạp thêm ${rawAmount} ${symbol} vào Lock #${key} thành công!`, tx: hash });
      await refreshChainData();
      await refreshLookupIfMatches(lockId);
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError('');
    setLookupResult(null);
    if (!contractAddress || !isAddress(contractAddress) || contractHasCode === false) {
      setLookupError('Chưa kết nối contract hợp lệ.');
      return;
    }
    const idNum = Number(lookupIdInput);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      setLookupError('Lock ID phải là số nguyên dương >= 1.');
      return;
    }
    try {
      setBusyAction('lookup');
      const items = await fetchLockDetails(getAddress(contractAddress), [BigInt(idNum)]);
      setLookupResult(items[0] ?? null);
    } catch (err) {
      setLookupError(extractErrorMessage(err));
    } finally {
      setBusyAction('');
    }
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(''), 1600);
  };

  const previewUnlockSec =
    Number.isFinite(Number(delaySecondsInput)) && Number(delaySecondsInput) > 0
      ? nowSec + Math.floor(Number(delaySecondsInput))
      : 0;

  const wrongWalletNetwork = Boolean(account && walletChainId && walletChainId !== network.id);
  const needsContractSetup = !contractAddress || contractHasCode === false || showSetup;

  const renderLockCard = (item: LockItem) => {
    const idKey = item.id.toString();
    const unlockSec = Number(item.unlockTime);
    const remaining = Math.max(0, unlockSec - nowSec);
    const isUnlocked = remaining === 0;
    const isOwner = Boolean(account && account.toLowerCase() === item.owner.toLowerCase());
    const isBeneficiary = Boolean(account && account.toLowerCase() === item.beneficiary.toLowerCase());
    const canWithdraw = isBeneficiary && isUnlocked && !item.withdrawn;
    const canOwnerModify = isOwner && !item.withdrawn && !isUnlocked;

    const extReq = item.extensionRequest;
    const hasPendingExtension = Boolean(extReq?.pending && !item.withdrawn && !isUnlocked);

    const isWithdrawing = busyAction === `withdraw-${idKey}`;
    const isRequestingExt = busyAction === `request-ext-${idKey}`;
    const isDepositing = busyAction === `deposit-${idKey}`;

    const isExtendOpen = expandedLockAction?.id === idKey && expandedLockAction.mode === 'extend';
    const isDepositOpen = expandedLockAction?.id === idKey && expandedLockAction.mode === 'deposit';

    const statusCode = item.withdrawn ? 'WITHDRAWN' : isUnlocked ? 'UNLOCKED' : 'LOCKED';

    return (
      <div
        key={idKey}
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 transition hover:border-slate-700"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs text-cyan-300">
              Lock #{idKey}
            </span>
            {statusCode === 'WITHDRAWN' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-400">
                <Check className="h-3 w-3" /> WITHDRAWN • Đã rút
              </span>
            ) : statusCode === 'UNLOCKED' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs text-emerald-300">
                <Unlock className="h-3 w-3" /> UNLOCKED • Sẵn sàng rút
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-300">
                <Clock className="h-3 w-3" /> LOCKED • {formatCountdown(remaining)}
              </span>
            )}
          </div>
          <div className="font-mono text-lg font-semibold text-white">
            {formatTokenAmount(item.amount)} <span className="text-xs text-slate-400">{symbol}</span>
          </div>
        </div>

        <div className="mt-3 grid gap-1.5 text-xs text-slate-400 sm:grid-cols-2">
          <div>
            Người gửi:{' '}
            <a
              href={`${network.explorerUrl}/address/${item.owner}`}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-slate-200 hover:text-cyan-300"
            >
              {shortAddress(item.owner)}
            </a>
          </div>
          <div>
            Thụ hưởng:{' '}
            <a
              href={`${network.explorerUrl}/address/${item.beneficiary}`}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-slate-200 hover:text-cyan-300"
            >
              {shortAddress(item.beneficiary)}
            </a>
          </div>
          <div className="sm:col-span-2">
            Thời điểm mở khóa: <span className="text-slate-200">{formatTimestamp(unlockSec)}</span>
          </div>
        </div>

        {/* Pending 2-party extension request banner */}
        {hasPendingExtension && extReq && (
          <div className="mt-3 rounded-xl border border-indigo-500/40 bg-indigo-500/10 p-3 text-xs">
            <div className="flex items-start gap-2 text-indigo-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <div className="font-semibold">
                  Đề xuất gia hạn #{extReq.requestId.toString()}: thêm +{extReq.extraSeconds.toString()} giây
                </div>
                <div className="mt-0.5 text-[11px] text-indigo-300/90">
                  Mốc mở khóa mới nếu duyệt: {formatTimestamp(unlockSec + Number(extReq.extraSeconds))}
                </div>
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-2">
              {isBeneficiary && (
                <>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleExtensionDecision('approveExtension', item.id, extReq.requestId)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {busyAction === `approveExtension-${idKey}` ? 'Đang duyệt...' : 'Duyệt gia hạn'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleExtensionDecision('rejectExtension', item.id, extReq.requestId)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/30 disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    {busyAction === `rejectExtension-${idKey}` ? 'Đang từ chối...' : 'Từ chối'}
                  </button>
                </>
              )}
              {isOwner && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleExtensionDecision('cancelExtension', item.id, extReq.requestId)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500 disabled:opacity-50"
                >
                  {busyAction === `cancelExtension-${idKey}` ? 'Đang hủy...' : 'Hủy đề xuất'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Owner actions while still LOCKED: requestExtension & depositMore */}
        {canOwnerModify && (
          <div className="mt-3 border-t border-slate-800/80 pt-3">
            <div className="flex flex-wrap gap-2">
              {!hasPendingExtension && (
                <button
                  type="button"
                  onClick={() =>
                    setExpandedLockAction(isExtendOpen ? null : { id: idKey, mode: 'extend' })
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    isExtendOpen
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500 hover:text-white'
                  }`}
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  Đề xuất gia hạn
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setExpandedLockAction(isDepositOpen ? null : { id: idKey, mode: 'deposit' })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  isDepositOpen
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500 hover:text-white'
                }`}
              >
                <PlusCircle className="h-3.5 w-3.5" />
                Nạp thêm {symbol}
              </button>
            </div>

            {isExtendOpen && !hasPendingExtension && (
              <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/80 p-3">
                <p className="text-[11px] text-slate-400">
                  Cơ chế đồng thuận 2 bên: đề xuất sẽ cần Beneficiary phê duyệt mới cộng vào mốc mở khóa.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {EXTEND_PRESETS.map((p) => (
                    <button
                      key={p.seconds}
                      type="button"
                      onClick={() =>
                        setExtendSecondsMap((prev) => ({ ...prev, [idKey]: String(p.seconds) }))
                      }
                      className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex gap-2">
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={extendSecondsMap[idKey] ?? '300'}
                    onChange={(e) =>
                      setExtendSecondsMap((prev) => ({ ...prev, [idKey]: e.target.value }))
                    }
                    placeholder="Số giây đề xuất"
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleRequestExtension(item.id)}
                    className="rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                  >
                    {isRequestingExt ? 'Đang gửi...' : 'Gửi đề xuất'}
                  </button>
                </div>
              </div>
            )}

            {isDepositOpen && (
              <div className="mt-3 flex gap-2 rounded-lg border border-slate-800 bg-slate-950/80 p-3">
                <input
                  type="text"
                  inputMode="decimal"
                  value={depositAmountMap[idKey] ?? '0.001'}
                  onChange={(e) =>
                    setDepositAmountMap((prev) => ({ ...prev, [idKey]: e.target.value }))
                  }
                  placeholder={`Số ${symbol} nạp thêm`}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleDepositMore(item.id)}
                  className="rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                >
                  {isDepositing ? 'Đang nạp...' : `Nạp thêm ${symbol}`}
                </button>
              </div>
            )}
          </div>
        )}

        {canWithdraw && (
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => handleWithdraw(item.id)}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Unlock className="h-4 w-4" />
            {isWithdrawing ? 'Đang rút...' : `Rút ${formatTokenAmount(item.amount)} ${symbol}`}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:py-10">
      {/* Header */}
      <header className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 backdrop-blur">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400 ring-1 ring-cyan-500/30">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">TimeLock Multi-User Vault</h1>
              <p className="text-xs text-slate-400">
                Khóa {symbol} on-chain • Gia hạn đồng thuận 2 bên • Kèm mô phỏng &amp; kiến thức Offline
              </p>
            </div>
          </div>

          {appMode === 'dapp' && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={network.id}
                onChange={(e) => {
                  const found = SUPPORTED_NETWORKS.find((n) => n.id === Number(e.target.value));
                  if (found) setNetwork(found);
                }}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
              >
                {SUPPORTED_NETWORKS.map((net) => (
                  <option key={net.id} value={net.id}>
                    {net.label} {net.testnet ? '(Testnet)' : '(Mainnet)'}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowSetup((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
                title="Cấu hình / Deploy Contract"
              >
                <Settings className="h-3.5 w-3.5" />
                Contract
              </button>

              {account ? (
                <button
                  type="button"
                  onClick={wrongWalletNetwork ? ensureWalletOnNetwork : refreshChainData}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                    wrongWalletNetwork
                      ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                      : 'border border-cyan-500/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20'
                  }`}
                >
                  <Wallet className="h-3.5 w-3.5" />
                  {wrongWalletNetwork
                    ? `Chuyển sang ${network.label}`
                    : `${shortAddress(account)} • ${formatTokenAmount(walletBalance, 4)} ${symbol}`}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyAction === 'connect'}
                  onClick={connectWallet}
                  className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
                >
                  <Wallet className="h-3.5 w-3.5" />
                  {busyAction === 'connect' ? 'Đang kết nối...' : 'Kết nối ví'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Mode Switcher: Live On-Chain dApp vs Offline Knowledge & Simulator */}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-800/90 pt-3.5">
          <button
            type="button"
            onClick={() => setAppMode('dapp')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              appMode === 'dapp'
                ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/40'
                : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Ứng dụng dApp (On-Chain)
          </button>
          <button
            type="button"
            onClick={() => setAppMode('knowledge')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              appMode === 'knowledge'
                ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/40'
                : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Kiến thức &amp; Mô phỏng (Offline)
          </button>
        </div>
      </header>

      {appMode === 'knowledge' ? (
        <KnowledgeHub />
      ) : (
        <>
          {/* Status banner */}
          {statusMsg && (
            <div
              className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
                statusMsg.type === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : statusMsg.type === 'err'
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                    : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200'
              }`}
            >
              <span className="break-all">{statusMsg.text}</span>
              {statusMsg.tx && (
                <a
                  href={`${network.explorerUrl}/tx/${statusMsg.tx}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 underline"
                >
                  Xem giao dịch <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}

          {/* Contract setup / 1-click deploy */}
          {needsContractSetup && (
            <section className="mt-5 rounded-2xl border border-cyan-500/30 bg-slate-900/90 p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Rocket className="h-4 w-4 text-cyan-400" />
                    Triển khai hoặc gắn địa chỉ TimeLock v3 ({network.label})
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    {contractHasCode === false
                      ? 'Địa chỉ hiện tại chưa có bytecode contract trên mạng này.'
                      : 'Nhập địa chỉ TimeLock đã deploy hoặc bấm Deploy để triển khai bản v3 (đồng thuận gia hạn 2 bên) trực tiếp từ MetaMask.'}
                  </p>
                </div>
              </div>

              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={addressDraft}
                  onChange={(e) => setAddressDraft(e.target.value)}
                  placeholder="0x... địa chỉ TimeLock contract"
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveContractAddress}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
                >
                  Lưu địa chỉ
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'deploy'}
                  onClick={handleDeployFromWallet}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                >
                  <Rocket className="h-3.5 w-3.5" />
                  {busyAction === 'deploy' ? 'Đang deploy...' : 'Deploy bằng ví'}
                </button>
              </div>
            </section>
          )}

          {/* Overview Stats */}
          <section className="mt-5 grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Contract đang kết nối</div>
              {contractAddress ? (
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-cyan-300">
                    {shortAddress(contractAddress)}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('contract', contractAddress)}
                    className="text-slate-400 hover:text-white"
                    title="Copy địa chỉ"
                  >
                    {copiedKey === 'contract' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                  <a
                    href={`${network.explorerUrl}/address/${contractAddress}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-slate-400 hover:text-white"
                    title="Mở trên Explorer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              ) : (
                <div className="mt-1.5 text-sm text-amber-300">Chưa gắn contract</div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Tổng TVL trong hợp đồng</div>
              <div className="mt-1.5 font-mono text-xl font-bold text-white">
                {formatTokenAmount(contractBalance)} <span className="text-xs font-normal text-slate-400">{symbol}</span>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400">Tổng số khoản khóa</span>
                <button
                  type="button"
                  onClick={refreshChainData}
                  disabled={loadingData}
                  className="text-slate-400 hover:text-cyan-300"
                  title="Làm mới dữ liệu"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? 'animate-spin' : ''}`} />
                </button>
              </div>
              <div className="mt-1.5 font-mono text-xl font-bold text-white">{lockCount.toString()}</div>
            </div>
          </section>

          {/* Main Grid */}
          <div className="mt-6 grid gap-6 lg:grid-cols-12">
            {/* Create Lock Form */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <LockIcon className="h-4 w-4 text-cyan-400" />
                Tạo khoản khóa mới
              </h2>

              <form onSubmit={handleCreateLock} className="mt-4 space-y-4">
                <div>
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-300">Địa chỉ thụ hưởng (Beneficiary)</label>
                    {account && (
                      <button
                        type="button"
                        onClick={() => setBeneficiaryInput(account)}
                        className="text-[11px] text-cyan-400 hover:underline"
                      >
                        Dùng ví của tôi
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    required
                    value={beneficiaryInput}
                    onChange={(e) => setBeneficiaryInput(e.target.value)}
                    placeholder="0x..."
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-300">Số lượng ({symbol})</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="0.01"
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-300">Thời gian khóa (giây)</label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={delaySecondsInput}
                    onChange={(e) => setDelaySecondsInput(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {DELAY_PRESETS.map((preset) => (
                      <button
                        key={preset.seconds}
                        type="button"
                        onClick={() => setDelaySecondsInput(String(preset.seconds))}
                        className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                          delaySecondsInput === String(preset.seconds)
                            ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  {previewUnlockSec > 0 && (
                    <p className="mt-2 text-[11px] text-slate-400">
                      Mở khóa dự kiến: <span className="text-slate-200">{formatTimestamp(previewUnlockSec)}</span>
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={Boolean(busyAction) || !contractAddress || contractHasCode === false}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <LockIcon className="h-4 w-4" />
                  {busyAction === 'create' ? 'Đang gửi giao dịch...' : `Khóa ${amountInput || '0'} ${symbol}`}
                </button>
              </form>
            </section>

            {/* Locks List & Lookup */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('received')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === 'received'
                      ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <ArrowDownLeft className="h-3.5 w-3.5" />
                  Được nhận ({receivedLocks.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('created')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === 'created'
                      ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  Đã gửi ({createdLocks.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('lookup')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === 'lookup'
                      ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Search className="h-3.5 w-3.5" />
                  Tra cứu ID
                </button>
              </div>

              <div className="mt-4 space-y-3">
                {activeTab === 'lookup' ? (
                  <>
                    <form onSubmit={handleLookup} className="flex gap-2">
                      <input
                        type="number"
                        min={1}
                        value={lookupIdInput}
                        onChange={(e) => setLookupIdInput(e.target.value)}
                        placeholder="Nhập Lock ID (vd: 1)"
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busyAction === 'lookup'}
                        className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
                      >
                        {busyAction === 'lookup' ? 'Đang tìm...' : 'Tra cứu'}
                      </button>
                    </form>
                    {lookupError && <p className="text-xs text-rose-300">{lookupError}</p>}
                    {lookupResult && renderLockCard(lookupResult)}
                  </>
                ) : !account ? (
                  <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-xs text-slate-400">
                    Kết nối ví để xem các khoản khóa gắn với địa chỉ của bạn, hoặc chuyển sang tab{' '}
                    <button
                      type="button"
                      onClick={() => setAppMode('knowledge')}
                      className="font-semibold text-indigo-300 underline hover:text-indigo-200"
                    >
                      Kiến thức &amp; Mô phỏng (Offline)
                    </button>
                    .
                  </div>
                ) : activeTab === 'received' ? (
                  receivedLocks.length ? (
                    receivedLocks.map(renderLockCard)
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-xs text-slate-400">
                      Chưa có khoản khóa nào gửi tới ví này.
                    </div>
                  )
                ) : createdLocks.length ? (
                  createdLocks.map(renderLockCard)
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-xs text-slate-400">
                    Bạn chưa tạo khoản khóa nào trên contract này.
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
