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
  ArrowDownLeft,
  ArrowUpRight,
  CalendarPlus,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Lock as LockIcon,
  PlusCircle,
  RefreshCw,
  Rocket,
  Search,
  Settings,
  ShieldCheck,
  Unlock,
  Wallet,
} from 'lucide-react';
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

interface LockItem {
  id: bigint;
  owner: Address;
  beneficiary: Address;
  amount: bigint;
  unlockTime: bigint;
  withdrawn: boolean;
  onChainStatus?: string;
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
  { label: '+1 phút', seconds: 60 },
  { label: '+5 phút', seconds: 300 },
  { label: '+1 giờ', seconds: 3600 },
  { label: '+1 ngày', seconds: 86400 },
  { label: '+7 ngày', seconds: 604800 },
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

  // Inline owner action state per lock card (extendLock / depositMore)
  const [openAction, setOpenAction] = useState<{ lockId: string; mode: 'extend' | 'deposit' } | null>(null);
  const [extendSecDraft, setExtendSecDraft] = useState<string>('300');
  const [depositAmtDraft, setDepositAmtDraft] = useState<string>('0.01');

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
    setOpenAction(null);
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
        text: 'Cài MetaMask hoặc Rabby Wallet để kết nối và ký giao dịch.',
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
          const data = await publicClient.readContract({
            address: addr,
            abi: TIMELOCK_ABI,
            functionName: 'getLock',
            args: [id],
          });

          let onChainStatus: string | undefined;
          try {
            onChainStatus = await publicClient.readContract({
              address: addr,
              abi: TIMELOCK_ABI,
              functionName: 'getLockStatus',
              args: [id],
            });
          } catch {
            // fallback if interacting with an older deployed contract
          }

          return {
            id,
            owner: data.owner,
            beneficiary: data.beneficiary,
            amount: data.amount,
            unlockTime: data.unlockTime,
            withdrawn: data.withdrawn,
            onChainStatus,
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
    refreshChainData();
  }, [refreshChainData]);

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
      setStatusMsg({ type: 'info', text: 'Đang mở ví để ký giao dịch deploy TimeLock...' });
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
        text: `Deploy thành công! Contract: ${deployed}. Copy địa chỉ này vào Vercel Env (VITE_CONTRACT_ADDRESS).`,
        tx: hash,
      });
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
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
      if (lookupResult && lookupResult.id === lockId) {
        const updated = await fetchLockDetails(getAddress(contractAddress), [lockId]);
        setLookupResult(updated[0] ?? null);
      }
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
    }
  };

  const handleExtendLock = async (lockId: bigint) => {
    if (!window.ethereum || !account || !contractAddress || !isAddress(contractAddress)) return;
    const extraNum = Number(extendSecDraft);
    if (!Number.isInteger(extraNum) || extraNum <= 0) {
      setStatusMsg({ type: 'err', text: 'Thời gian gia hạn phải là số nguyên dương (giây).' });
      return;
    }
    try {
      setBusyAction(`extend-${lockId.toString()}`);
      await ensureWalletOnNetwork();
      const walletClient = createWalletClient({
        account,
        chain: network.chain,
        transport: custom(window.ethereum),
      });

      setStatusMsg({ type: 'info', text: `Đang ký giao dịch gia hạn Lock #${lockId.toString()} thêm ${extraNum}s...` });
      const hash = await walletClient.writeContract({
        address: getAddress(contractAddress),
        abi: TIMELOCK_ABI,
        functionName: 'extendLock',
        args: [lockId, BigInt(extraNum)],
      });

      setStatusMsg({ type: 'info', text: 'Đang chờ xác nhận gia hạn on-chain...', tx: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error('extendLock bị revert.');

      setStatusMsg({ type: 'ok', text: `Gia hạn Lock #${lockId.toString()} thêm ${formatCountdown(extraNum)} thành công!`, tx: hash });
      setOpenAction(null);
      await refreshChainData();
      if (lookupResult && lookupResult.id === lockId) {
        const updated = await fetchLockDetails(getAddress(contractAddress), [lockId]);
        setLookupResult(updated[0] ?? null);
      }
    } catch (err) {
      setStatusMsg({ type: 'err', text: extractErrorMessage(err) });
    } finally {
      setBusyAction('');
    }
  };

  const handleDepositMore = async (lockId: bigint) => {
    if (!window.ethereum || !account || !contractAddress || !isAddress(contractAddress)) return;
    let valueWei: bigint;
    try {
      valueWei = parseEther(depositAmtDraft.trim());
      if (valueWei <= 0n) throw new Error('Số tiền nạp thêm phải lớn hơn 0.');
    } catch {
      setStatusMsg({ type: 'err', text: `Số lượng ${symbol} nạp thêm không hợp lệ.` });
      return;
    }
    try {
      setBusyAction(`deposit-${lockId.toString()}`);
      await ensureWalletOnNetwork();
      const walletClient = createWalletClient({
        account,
        chain: network.chain,
        transport: custom(window.ethereum),
      });

      setStatusMsg({ type: 'info', text: `Đang ký giao dịch nạp thêm ${depositAmtDraft} ${symbol} vào Lock #${lockId.toString()}...` });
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

      setStatusMsg({ type: 'ok', text: `Đã nạp thêm ${depositAmtDraft} ${symbol} vào Lock #${lockId.toString()}!`, tx: hash });
      setOpenAction(null);
      await refreshChainData();
      if (lookupResult && lookupResult.id === lockId) {
        const updated = await fetchLockDetails(getAddress(contractAddress), [lockId]);
        setLookupResult(updated[0] ?? null);
      }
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
    const idStr = item.id.toString();
    const unlockSec = Number(item.unlockTime);
    const remaining = Math.max(0, unlockSec - nowSec);
    const isUnlocked = remaining === 0;
    const derivedStatus = item.withdrawn ? 'WITHDRAWN' : isUnlocked ? 'UNLOCKED' : 'LOCKED';
    const isBeneficiary = Boolean(account && account.toLowerCase() === item.beneficiary.toLowerCase());
    const isOwner = Boolean(account && account.toLowerCase() === item.owner.toLowerCase());
    const canWithdraw = isBeneficiary && isUnlocked && !item.withdrawn;
    const canOwnerModify = isOwner && !item.withdrawn && !isUnlocked;

    const isWithdrawing = busyAction === `withdraw-${idStr}`;
    const isExtending = busyAction === `extend-${idStr}`;
    const isDepositing = busyAction === `deposit-${idStr}`;
    const isExtendOpen = openAction?.lockId === idStr && openAction.mode === 'extend';
    const isDepositOpen = openAction?.lockId === idStr && openAction.mode === 'deposit';

    return (
      <div
        key={idStr}
        className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 transition hover:border-slate-300 hover:shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 font-mono text-xs font-semibold text-sky-700">
              Lock #{idStr}
            </span>
            {item.withdrawn ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-200/70 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                <Check className="h-3 w-3" /> WITHDRAWN • Đã rút
              </span>
            ) : isUnlocked ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                <Unlock className="h-3 w-3" /> UNLOCKED • Sẵn sàng rút
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                <Clock className="h-3 w-3" /> LOCKED • {formatCountdown(remaining)}
              </span>
            )}
            {item.onChainStatus && (
              <span
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500"
                title="Trạng thái đọc trực tiếp từ getLockStatus(lockId)"
              >
                status: {item.onChainStatus || derivedStatus}
              </span>
            )}
          </div>
          <div className="font-mono text-lg font-bold text-slate-900">
            {formatTokenAmount(item.amount)} <span className="text-xs font-medium text-slate-500">{symbol}</span>
          </div>
        </div>

        <div className="mt-3 grid gap-1.5 text-xs text-slate-500 sm:grid-cols-2">
          <div>
            Người gửi:{' '}
            <a
              href={`${network.explorerUrl}/address/${item.owner}`}
              target="_blank"
              rel="noreferrer"
              className="font-mono font-medium text-slate-800 hover:text-sky-600"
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
              className="font-mono font-medium text-slate-800 hover:text-sky-600"
            >
              {shortAddress(item.beneficiary)}
            </a>
          </div>
          <div className="sm:col-span-2">
            Thời điểm mở khóa: <span className="font-medium text-slate-800">{formatTimestamp(unlockSec)}</span>
          </div>
        </div>

        {/* Owner controls: extendLock & depositMore when LOCKED */}
        {canOwnerModify && (
          <div className="mt-3 border-t border-slate-200 pt-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  setOpenAction(isExtendOpen ? null : { lockId: idStr, mode: 'extend' })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  isExtendOpen
                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-amber-300 hover:bg-amber-50/50'
                }`}
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                Gia hạn (extendLock)
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  setOpenAction(isDepositOpen ? null : { lockId: idStr, mode: 'deposit' })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  isDepositOpen
                    ? 'border-sky-300 bg-sky-50 text-sky-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50/50'
                }`}
              >
                <PlusCircle className="h-3.5 w-3.5" />
                Nạp thêm {symbol} (depositMore)
              </button>
            </div>

            {isExtendOpen && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                <div className="text-xs font-semibold text-amber-900">Gia hạn thêm thời gian khóa (giây)</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {EXTEND_PRESETS.map((p) => (
                    <button
                      key={p.seconds}
                      type="button"
                      onClick={() => setExtendSecDraft(String(p.seconds))}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                        extendSecDraft === String(p.seconds)
                          ? 'bg-amber-600 text-white'
                          : 'border border-amber-200 bg-white text-amber-800 hover:bg-amber-100'
                      }`}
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
                    value={extendSecDraft}
                    onChange={(e) => setExtendSecDraft(e.target.value)}
                    className="flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-amber-500 focus:outline-none"
                    placeholder="Số giây gia hạn"
                  />
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleExtendLock(item.id)}
                    className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                  >
                    {isExtending ? 'Đang gia hạn...' : 'Xác nhận gia hạn'}
                  </button>
                </div>
                {Number(extendSecDraft) > 0 && (
                  <p className="mt-1.5 text-[11px] text-amber-800">
                    Mở khóa mới dự kiến: <span className="font-mono font-semibold">{formatTimestamp(unlockSec + Math.floor(Number(extendSecDraft)))}</span>
                  </p>
                )}
              </div>
            )}

            {isDepositOpen && (
              <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50/70 p-3">
                <div className="text-xs font-semibold text-sky-900">Nạp thêm {symbol} vào Lock #{idStr}</div>
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={depositAmtDraft}
                    onChange={(e) => setDepositAmtDraft(e.target.value)}
                    className="flex-1 rounded-lg border border-sky-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
                    placeholder={`Số lượng ${symbol}`}
                  />
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleDepositMore(item.id)}
                    className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                  >
                    {isDepositing ? 'Đang nạp...' : `Nạp +${depositAmtDraft || '0'} ${symbol}`}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {canWithdraw && (
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => handleWithdraw(item.id)}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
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
      <header className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white/95 p-5 shadow-sm backdrop-blur sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-sky-200 bg-sky-50 text-sky-600">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">TimeLock Multi-User Vault</h1>
            <p className="text-xs text-slate-500">
              Khóa, gia hạn &amp; nạp thêm {symbol} theo thời gian on-chain • Không cần trung gian
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={network.id}
            onChange={(e) => {
              const found = SUPPORTED_NETWORKS.find((n) => n.id === Number(e.target.value));
              if (found) setNetwork(found);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-sky-500 focus:outline-none"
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
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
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
                  ? 'bg-amber-500 text-white hover:bg-amber-600'
                  : 'border border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100'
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
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
            >
              <Wallet className="h-3.5 w-3.5" />
              {busyAction === 'connect' ? 'Đang kết nối...' : 'Kết nối ví'}
            </button>
          )}
        </div>
      </header>

      {/* Status banner */}
      {statusMsg && (
        <div
          className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            statusMsg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : statusMsg.type === 'err'
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-sky-200 bg-sky-50 text-sky-800'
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
        <section className="mt-5 rounded-2xl border border-sky-200 bg-gradient-to-b from-white to-sky-50/50 p-5 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Rocket className="h-4 w-4 text-sky-600" />
                Triển khai hoặc gắn địa chỉ TimeLock ({network.label})
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {contractHasCode === false
                  ? 'Địa chỉ hiện tại chưa có bytecode contract trên mạng này.'
                  : 'Nhập địa chỉ TimeLock đã deploy hoặc bấm Deploy để triển khai trực tiếp từ MetaMask (không cần lộ private key).'}
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={addressDraft}
              onChange={(e) => setAddressDraft(e.target.value)}
              placeholder="0x... địa chỉ TimeLock contract"
              className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveContractAddress}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              Lưu địa chỉ
            </button>
            <button
              type="button"
              disabled={busyAction === 'deploy'}
              onClick={handleDeployFromWallet}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Rocket className="h-3.5 w-3.5" />
              {busyAction === 'deploy' ? 'Đang deploy...' : 'Deploy bằng ví'}
            </button>
          </div>
        </section>
      )}

      {/* Overview Stats */}
      <section className="mt-5 grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">Contract đang kết nối</div>
          {contractAddress ? (
            <div className="mt-1.5 flex items-center gap-2">
              <span className="font-mono text-sm font-semibold text-sky-700">
                {shortAddress(contractAddress)}
              </span>
              <button
                type="button"
                onClick={() => copyText('contract', contractAddress)}
                className="text-slate-400 hover:text-slate-800"
                title="Copy địa chỉ"
              >
                {copiedKey === 'contract' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
              <a
                href={`${network.explorerUrl}/address/${contractAddress}`}
                target="_blank"
                rel="noreferrer"
                className="text-slate-400 hover:text-slate-800"
                title="Mở trên Explorer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          ) : (
            <div className="mt-1.5 text-sm font-medium text-amber-600">Chưa gắn contract</div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">Tổng TVL trong hợp đồng</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {formatTokenAmount(contractBalance)} <span className="text-xs font-normal text-slate-500">{symbol}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-500">Tổng số khoản khóa</span>
            <button
              type="button"
              onClick={refreshChainData}
              disabled={loadingData}
              className="text-slate-400 hover:text-sky-600"
              title="Làm mới dữ liệu"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">{lockCount.toString()}</div>
        </div>
      </section>

      {/* Main Grid */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        {/* Create Lock Form */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <LockIcon className="h-4 w-4 text-sky-600" />
            Tạo khoản khóa mới
          </h2>

          <form onSubmit={handleCreateLock} className="mt-4 space-y-4">
            <div>
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700">Địa chỉ thụ hưởng (Beneficiary)</label>
                {account && (
                  <button
                    type="button"
                    onClick={() => setBeneficiaryInput(account)}
                    className="text-[11px] font-medium text-sky-600 hover:underline"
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
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">Số lượng ({symbol})</label>
              <input
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="0.01"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">Thời gian khóa (giây)</label>
              <input
                type="number"
                min={1}
                step={1}
                required
                value={delaySecondsInput}
                onChange={(e) => setDelaySecondsInput(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {DELAY_PRESETS.map((preset) => (
                  <button
                    key={preset.seconds}
                    type="button"
                    onClick={() => setDelaySecondsInput(String(preset.seconds))}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      delaySecondsInput === String(preset.seconds)
                        ? 'border border-sky-300 bg-sky-50 text-sky-700'
                        : 'border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              {previewUnlockSec > 0 && (
                <p className="mt-2 text-[11px] text-slate-500">
                  Mở khóa dự kiến: <span className="font-medium text-slate-800">{formatTimestamp(previewUnlockSec)}</span>
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={Boolean(busyAction) || !contractAddress || contractHasCode === false}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <LockIcon className="h-4 w-4" />
              {busyAction === 'create' ? 'Đang gửi giao dịch...' : `Khóa ${amountInput || '0'} ${symbol}`}
            </button>
          </form>
        </section>

        {/* Locks List & Lookup */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
            <button
              type="button"
              onClick={() => setActiveTab('received')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'received'
                  ? 'border border-sky-300 bg-sky-50 text-sky-700'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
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
                  ? 'border border-sky-300 bg-sky-50 text-sky-700'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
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
                  ? 'border border-sky-300 bg-sky-50 text-sky-700'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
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
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busyAction === 'lookup'}
                    className="rounded-lg border border-slate-300 bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-200"
                  >
                    {busyAction === 'lookup' ? 'Đang tìm...' : 'Tra cứu'}
                  </button>
                </form>
                {lookupError && <p className="text-xs text-rose-600">{lookupError}</p>}
                {lookupResult && renderLockCard(lookupResult)}
              </>
            ) : !account ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 py-10 text-center text-xs text-slate-500">
                Kết nối ví để xem các khoản khóa gắn với địa chỉ của bạn.
              </div>
            ) : activeTab === 'received' ? (
              receivedLocks.length ? (
                receivedLocks.map(renderLockCard)
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 py-10 text-center text-xs text-slate-500">
                  Chưa có khoản khóa nào gửi tới ví này.
                </div>
              )
            ) : createdLocks.length ? (
              createdLocks.map(renderLockCard)
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 py-10 text-center text-xs text-slate-500">
                Bạn chưa tạo khoản khóa nào trên contract này.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
