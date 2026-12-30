// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract TimeLock {
    // ------------------------------------P1 - CẤU TRÚC KHÓA & YÊU CẦU GIA HẠN ------------------------------
    // Cấu trúc tạo khoản khóa
    struct Lock {
        address owner; // địa chỉ người tạo khóa
        address payable beneficiary; // địa chỉ người thụ hưởng
        uint256 amount; // số lượng ETH (Wei)
        uint256 unlockTime; // thời điểm mở khóa (Unix timestamp, giây)
        bool withdrawn; // check đã rút hay chưa
    }

    // Cấu trúc yêu cầu gia hạn
    struct ExtensionRequest {
        uint256 extraSeconds; // số giây đề xuất gia hạn thêm
        uint256 requestId; // ID yêu cầu gia hạn
        bool pending; // check true là đang chờ, false là đã kết thúc xử lý
    }

    // ------------------------------------P2 - KHAI BÁO BIẾN QUẢN LÝ ------------------------------
    uint256 public lockCount; // biến đếm tổng số khoản khóa đã tạo
    mapping(uint256 => Lock) private locks; // ID khoản khóa -> Thông tin khoản khóa; locks[1] -> khoản số 1
    mapping(address => uint256[]) private createdLocks; // ĐC người dùng -> DS ID khoản khóa họ tạo ra
    mapping(address => uint256[]) private receivedLocks; // ĐC người dùng -> DS ID khoản khóa họ thụ hưởng

    mapping(uint256 => ExtensionRequest) private extensionRequests; // ID khoản khóa -> yêu cầu gia hạn hiện tại
    uint256 public extensionRequestCount; // biến đếm tổng số yêu cầu gia hạn đã tạo

    //-------------------------------------P3 - KHAI BÁO SỰ KIỆN ---------------------------------------
    //LockCreated: Sự kiện tạo khoản khóa
    //Withdrawn: Sự kiện rút tiền
    //LockExtended: Sự kiện gia hạn thời gian thành công
    //DepositAdded: Sự kiện nạp thêm ETH
    //ExtensionRequested: Owner gửi đề xuất gia hạn
    //ExtensionApproved: Beneficiary duyệt yêu cầu gia hạn
    //ExtensionRejected: Beneficiary từ chối yêu cầu gia hạn
    //ExtensionCancelled: Owner hủy yêu cầu gia hạn đang chờ
    event ExtensionRequested(
        uint256 indexed lockId,
        uint256 indexed requestId,
        uint256 extraSeconds
    );
    event ExtensionApproved(uint256 indexed lockId, uint256 indexed requestId);
    event ExtensionRejected(uint256 indexed lockId, uint256 indexed requestId);
    event ExtensionCancelled(uint256 indexed lockId, uint256 indexed requestId);

    event LockCreated(
        uint256 indexed lockId,
        address indexed owner,
        address indexed beneficiary,
        uint256 amount,
        uint256 unlockTime
    );
    event Withdrawn(
        uint256 indexed lockId,
        address indexed beneficiary,
        uint256 amount
    );
    event LockExtended(
        uint256 indexed lockId,
        uint256 oldUnlockTime,
        uint256 newUnlockTime
    );
    event DepositAdded(
        uint256 indexed lockId,
        address indexed owner,
        uint256 addedAmount,
        uint256 totalAmount
    );

    //-----------------------------------P4 - Hàm createLock() - Tạo khoản khóa ETH -------------------------------
    function createLock(
        address payable beneficiary,
        uint256 delaySeconds // số giây muốn khóa
    ) external payable returns (uint256) {
        require(msg.value > 0, "No ETH"); // tiền ETH phải lớn hơn 0
        require(delaySeconds > 0, "Invalid delay"); // thời gian khóa phải lớn hơn 0
        require(beneficiary != address(0), "Invalid beneficiary"); // địa chỉ người nhận khác 0
        require(beneficiary != address(this), "Invalid beneficiary"); // địa chỉ người nhận khác địa chỉ hợp đồng
        lockCount++; // tăng ID khoản khóa

        // Lưu thông tin khoản khóa vào mapping locks theo mã lockCount
        // owner: msg.sender -> người tạo khoản khóa
        // beneficiary -> người thụ hưởng được truyền vào
        // amount: msg.value -> số ETH gửi kèm (Wei)
        // unlockTime -> thời điểm block hiện tại + delaySeconds
        // withdrawn -> mặc định false (chưa rút)
        locks[lockCount] = Lock({
            owner: msg.sender,
            beneficiary: beneficiary,
            amount: msg.value,
            unlockTime: block.timestamp + delaySeconds,
            withdrawn: false
        });

        createdLocks[msg.sender].push(lockCount); // thêm ID vào DS khoản đã tạo của Owner
        receivedLocks[beneficiary].push(lockCount); // thêm ID vào DS khoản thụ hưởng của Beneficiary
        emit LockCreated(
            lockCount,
            msg.sender,
            beneficiary,
            msg.value,
            locks[lockCount].unlockTime
        );
        return lockCount; // trả về ID khoản khóa vừa tạo
    }

    // ---------------------------------- Hàm withdraw() - Rút ETH -----------------------------
    function withdraw(uint256 lockId) external {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // lockId phải từ 1 đến lockCount
        Lock storage item = locks[lockId]; // tạo tham chiếu trực tiếp tới khoản khóa trong storage
        require(msg.sender == item.beneficiary, "Not beneficiary"); // người gọi phải là người thụ hưởng
        require(block.timestamp >= item.unlockTime, "Still locked"); // thời gian hiện tại phải >= thời điểm mở khóa
        require(!item.withdrawn, "Already withdrawn"); // chưa rút mới được rút
        item.withdrawn = true; // cập nhật trạng thái trước khi chuyển ETH (chuẩn CEI chống reentrancy)
        (bool success, ) = item.beneficiary.call{value: item.amount}(""); // gửi toàn bộ ETH của khoản khóa bằng call
        require(success, "Transfer failed"); // nếu gửi lỗi thì hoàn tác toàn bộ giao dịch
        emit Withdrawn(lockId, item.beneficiary, item.amount); // phát sự kiện rút tiền thành công
    }

    //---------------------------------- Hàm getLockStatus() - Kiểm tra trạng thái khóa --------------------
    function getLockStatus(
        uint256 lockId
    ) external view returns (string memory) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check ID hợp lệ
        if (locks[lockId].withdrawn) return "WITHDRAWN"; // đã rút thì trả về WITHDRAWN
        if (block.timestamp >= locks[lockId].unlockTime) return "UNLOCKED"; // hết hạn chưa rút thì UNLOCKED
        return "LOCKED"; // chưa đến hạn thì LOCKED
    }

    // ----------------------------- Hàm requestExtension() - Owner đề xuất gia hạn ------------------------
    function requestExtension(uint256 lockId, uint256 extraSeconds) external {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check ID khoản khóa
        Lock storage item = locks[lockId]; // tạo tham chiếu đến khóa cần gia hạn
        require(msg.sender == item.owner, "Not owner"); // check xem có phải người tạo không
        require(!item.withdrawn, "Already withdrawn"); // chưa rút mới được đề xuất
        require(block.timestamp < item.unlockTime, "Lock expired"); // phải còn hạn khóa mới được gia hạn
        require(extraSeconds > 0, "Invalid extension"); // số giây gia hạn phải lớn hơn 0
        require(
            extraSeconds <= type(uint256).max - item.unlockTime,
            "Extension overflow"
        ); // tránh phép cộng bị tràn uint256
        require(!extensionRequests[lockId].pending, "Request already pending"); // mỗi khoản chỉ có 1 yêu cầu đang chờ
        extensionRequestCount++; // tăng bộ đếm để cấp requestId mới
        extensionRequests[lockId] = ExtensionRequest(
            extraSeconds,
            extensionRequestCount,
            true
        ); // lưu đề xuất; chưa đổi unlockTime
        emit ExtensionRequested(lockId, extensionRequestCount, extraSeconds); // phát sự kiện đề xuất gia hạn
    }

    // ----------------------------- Hàm approveExtension() - Beneficiary duyệt gia hạn ------------------------
    function approveExtension(uint256 lockId, uint256 requestId) external {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check ID khoản khóa
        Lock storage item = locks[lockId]; // tham chiếu đến thông tin khoản khóa
        ExtensionRequest storage req = extensionRequests[lockId]; // tham chiếu đến yêu cầu gia hạn
        require(msg.sender == item.beneficiary, "Not beneficiary"); // chỉ Beneficiary mới có quyền duyệt
        require(!item.withdrawn, "Already withdrawn"); // chưa rút mới được duyệt
        require(block.timestamp < item.unlockTime, "Lock expired"); // khoản khóa phải chưa hết hạn
        require(req.pending, "No pending request"); // phải có yêu cầu đang chờ xử lý
        require(req.requestId == requestId, "Request ID mismatch"); // khớp đúng requestId, tránh duyệt nhầm
        uint256 oldUnlockTime = item.unlockTime; // lưu lại mốc mở khóa cũ để emit event
        item.unlockTime += req.extraSeconds; // cộng thêm thời gian khóa sau khi Beneficiary đồng ý
        req.pending = false; // đóng yêu cầu để không duyệt lại lần 2
        emit ExtensionApproved(lockId, requestId); // phát sự kiện đã duyệt yêu cầu
        emit LockExtended(lockId, oldUnlockTime, item.unlockTime); // phát sự kiện mốc mở khóa cũ -> mới
    }

    // ----------------------------- Hàm rejectExtension() - Beneficiary từ chối gia hạn ------------------------
    function rejectExtension(uint256 lockId, uint256 requestId) external {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check ID khoản khóa
        require(msg.sender == locks[lockId].beneficiary, "Not beneficiary"); // chỉ Beneficiary mới được từ chối
        ExtensionRequest storage req = extensionRequests[lockId]; // tham chiếu đến yêu cầu gia hạn
        require(req.pending, "No pending request"); // phải có yêu cầu đang chờ
        require(req.requestId == requestId, "Request ID mismatch"); // check đúng requestId
        req.pending = false; // đóng yêu cầu, unlockTime giữ nguyên
        emit ExtensionRejected(lockId, requestId); // phát sự kiện từ chối gia hạn
    }

    // ----------------------------- Hàm cancelExtension() - Owner hủy đề xuất gia hạn ------------------------
    function cancelExtension(uint256 lockId, uint256 requestId) external {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check ID khoản khóa
        require(msg.sender == locks[lockId].owner, "Not owner"); // chỉ Owner mới được hủy đề xuất của mình
        ExtensionRequest storage req = extensionRequests[lockId]; // tham chiếu đến yêu cầu gia hạn
        require(req.pending, "No pending request"); // phải có yêu cầu đang chờ
        require(req.requestId == requestId, "Request ID mismatch"); // check đúng requestId
        req.pending = false; // đóng yêu cầu, unlockTime giữ nguyên
        emit ExtensionCancelled(lockId, requestId); // phát sự kiện hủy đề xuất
    }

    // ----------------------------- Hàm getExtensionRequest() - Xem yêu cầu gia hạn ------------------------
    function getExtensionRequest(
        uint256 lockId
    )
        external
        view
        returns (uint256 extraSeconds, uint256 requestId, bool pending)
    {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check ID khoản khóa
        ExtensionRequest storage req = extensionRequests[lockId]; // tham chiếu đến yêu cầu gia hạn
        return (
            req.extraSeconds,
            req.requestId,
            req.pending &&
                !locks[lockId].withdrawn &&
                block.timestamp < locks[lockId].unlockTime // hết hạn hoặc đã rút thì coi như không còn pending
        );
    }

    // --------------------------- Hàm depositMore() - Nạp thêm ETH ---------------------------
    function depositMore(uint256 lockId) external payable {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check lockId
        Lock storage item = locks[lockId]; // lấy thông tin khoản khóa từ mapping
        require(msg.sender == item.owner, "Not owner"); // check người gọi có phải Owner không
        require(!item.withdrawn, "Already withdrawn"); // check khoản khóa đã rút chưa
        require(block.timestamp < item.unlockTime, "Lock expired"); // phải còn hạn khóa mới nạp thêm được
        require(msg.value > 0, "No ETH"); // số tiền gửi thêm phải lớn hơn 0
        item.amount += msg.value; // cộng thêm ETH vào khoản hiện có, không đổi ID/Beneficiary/hạn
        emit DepositAdded(lockId, msg.sender, msg.value, item.amount); // phát sự kiện nạp thêm
    }

    // ------------------------ Hàm getLock() - Xem thông tin khoản khóa ------------------
    // Lock memory: trả về bản sao cấu trúc Lock trong bộ nhớ tạm
    function getLock(uint256 lockId) external view returns (Lock memory) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check ID hợp lệ
        return locks[lockId]; // trả về thông tin khoản khóa có ID tương ứng
    }

    // ----------------------- Hàm remainingTime() - Kiểm tra thời gian còn lại --------------------
    function remainingTime(uint256 lockId) external view returns (uint256) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check ID
        if (block.timestamp >= locks[lockId].unlockTime) return 0; // hết hạn thì trả 0, tránh trừ âm
        return locks[lockId].unlockTime - block.timestamp; // thời điểm mở khóa - thời gian hiện tại
    }

    // -------------------------- Hàm getBalance() - Kiểm tra số ETH còn khóa ---------------
    function getBalance(uint256 lockId) external view returns (uint256) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check lockId
        if (locks[lockId].withdrawn) return 0; // đã rút thì trả về 0
        return locks[lockId].amount; // chưa rút thì trả về số ETH trong khoản khóa
    }

    // -------------------------- Hàm getUserLocks() - Xem danh sách khoản khóa của người dùng ---------
    function getUserLocks(
        address user // địa chỉ ví cần tra cứu
    ) external view returns (uint256[] memory, uint256[] memory) {
        return (createdLocks[user], receivedLocks[user]); // mảng 1: đã tạo; mảng 2: thụ hưởng (giữ cả lịch sử)
    }

    // --------------------- Hàm getContractBalance() - Xem số dư Smart Contract ------
    function getContractBalance() external view returns (uint256) {
        return address(this).balance; // lấy tổng số dư ETH thực tế của hợp đồng (Wei)
    }
}
