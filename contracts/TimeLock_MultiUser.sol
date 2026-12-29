// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract TimeLock {
    // ------------------------------------P1 - CẤU TRÚC KHÓA ------------------------------
    struct Lock {
        address owner; // địa chỉ người tạo khóa
        address payable beneficiary; // địa chỉ người thụ hưởng
        uint256 amount; // số lượng ETH
        uint256 unlockTime; // thời gian khóa (giây)
        bool withdrawn; // check rút hay chưa
    }
    // ------------------------------------P2 - KHAI BÁO BIẾN QUẢN LÝ ------------------------------
    uint256 public lockCount; // biến đếm tổng số khoản khóa đã tạo
    mapping(uint256 => Lock) private locks; // ID khoản khóa -> Thông tin khoản khóa; locks[1] -> Thông tin khoản khóa số 1
    mapping(address => uint256[]) private createdLocks; // ĐC người dùng -> DS ID khoản khóa họ tạo ra; createdLocks[Vinh] = [1,2,3]
    mapping(address => uint256[]) private receivedLocks; // ĐC người dùng -> DS ID khoản khóa họ thụ hưởng

    //-------------------------------------P3 - KHAI BÁO SỰ KIỆN ---------------------------------------
    //LockCreated: Sự kiện tạo khoản khóa
    //Withdrawn: Sự kiện rút tiền
    //LockExtended: Sự kiện gia hạn thời gian
    //DepositAdded: Sự kiện nạp thêm ETH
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

    //-----------------------------------P4 - Hàm createdLock() - Tạo khoản khóa ETH -------------------------------

    function createLock(
        address payable beneficiary,
        uint256 delaySeconds
    ) external payable returns (uint256) {
        require(msg.value > 0, "No ETH"); // Tiền ETH phải lớn hơn 0
        require(delaySeconds > 0, "Invalid delay"); // Thời gian khóa phải lơn hơn 0
        require(beneficiary != address(0), "Invalid beneficiary"); // Địa chỉ người nhận khác 0
        require(beneficiary != address(this), "Invalid beneficiary"); // Địa chỉ người nhận khác địa chỉ hợp đồng
        lockCount++; // Tăng ID khoản khóa

        // Sổ cái locks theo mã số lockCount
        // locks: Mapping lưu thông tin khoản khóa
        // owner: msg.sender: Lưu địa chỉ người gọi hàm làm chủ sở hữu khoản khóa
        // beneficiary: benefiary: Lưu địa chỉa người thụ hưởng đc chuyền vào khi gọi hàm
        // amount: msg.value: Lưu số ETH mà người dùng gửi vào hợp đồng
        // unlockTime: Thời gian khóa
        // withdrawn: Đánh dấu khoản khóa chưa được rút
        locks[lockCount] = Lock({
            owner: msg.sender,
            beneficiary: beneficiary,
            amount: msg.value,
            unlockTime: block.timestamp + delaySeconds,
            withdrawn: false
        });

        // Lưu danh sách người tạo
        // createdLocks: Mapping lưu danh sách khoản khóa do từng người tạo
        // msg.sender: Địa chỉ người tạo
        // .push(): Thêm phần tử vào cuối mảng
        // lockCount: ID khoản khóa vừa tạo

        // Lưu danh sách người thụ hưởng
        // beneficiary: Địa chỉ người thụ hưởng
        // locks[lockCount].unlockTime: Truy vấn lockTime
        createdLocks[msg.sender].push(lockCount);
        receivedLocks[beneficiary].push(lockCount);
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
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // lockID phải lớn hơn 0 và nhỏ hơn tổng lockID
        Lock storage item = locks[lockId]; // Tạo tham chiếu lockID, gán biến item
        require(msg.sender == item.beneficiary, "Not beneficiary"); // người gọi hàm = địa chỉ người thụ hưởng
        require(block.timestamp >= item.unlockTime, "Still locked"); // Thời gian hiện tại phải >= thời gian khóa
        require(!item.withdrawn, "Already withdrawn"); // nếu chưa false thì đc rút
        item.withdrawn = true; // gán lại = true là đã rút
        (bool success, ) = item.beneficiary.call{value: item.amount}(""); // thực hiện call hàm cấp thấp đến địa chỉ nhận,
        // {value: item.amount}: gửi lượng ETH bằng số tiền đang khóa
        // success: biến Boolean cho biết thao tác gọi thành công hay thất bại
        require(success, "Transfer failed"); // Kiểm tra biến success, đúng thì qua, sai thì failed
        emit Withdrawn(lockId, item.beneficiary, item.amount); // Ghi nhận sự kiện rút tiền thành công
    }

    //----------------------------------Hàm getLockStatus - Kiểm tra trạng thái khóa--------------------

    function getLockStatus(
        uint256 lockId
    ) external view returns (string memory) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID");
        if (locks[lockId].withdrawn) return "WITHDRAWN"; // nếu đã rút thì trả về WITHDRAWN
        if (block.timestamp >= locks[lockId].unlockTime) return "UNLOCKED"; // nếu thời gian hiện tại lớn hơn thời gian khóa thì UNLOCKED
        return "LOCKED";
    }

    // ----------------------------- Hàm extendLock() - Gia hạn khóa ------------------------
    function extendLock(uint256 lockId, uint256 extraSeconds) external {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // Check ID khoản khóa
        Lock storage item = locks[lockId]; // Tạo biến tham chiếu đến khóa cần gia hạn
        require(msg.sender == item.owner, "Not owner"); // check xem có phải người tạo ko
        require(!item.withdrawn, "Already withdrawn"); // check xem đã đc rút chưa, nếu chưa mới đc gia hạn
        require(block.timestamp < item.unlockTime, "Lock expired"); // check xem còn hạn khóa không
        require(extraSeconds > 0, "Invalid extension"); // gia hạn thời gian khóa phải lớn hơn 0
        uint256 oldUnlockTime = item.unlockTime; // thời gian hiện tại lưu vào khóa cũ
        item.unlockTime += extraSeconds; // thời gian hiện tại = thời gian hiện tại + thời gian thêm
        emit LockExtended(lockId, oldUnlockTime, item.unlockTime); // ghi/phát sự kiện
    }

    // --------------------------- Hàm depositMore() - Nạp thêm ETH ---------------------------
    function depositMore(uint256 lockId) external payable {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // check lockID
        Lock storage item = locks[lockId]; // Lấy thông tin khoản khóa từ mapping và tạo biến tham chiếu item
        require(msg.sender == item.owner, "Not owner"); // check xem người gọi có phải người tạo không
        require(!item.withdrawn, "Already withdrawn"); // check xem khoản khóa đã được rút chưa
        require(block.timestamp < item.unlockTime, "Lock expired"); // check thời gian hiện tại phải nhỏ hơn thời gian khóa
        require(msg.value > 0, "No ETH"); // số tiền ETH phải lớn hơn 0
        item.amount += msg.value; // số ETH hiện tại + số ETH mới
        emit DepositAdded(lockId, msg.sender, msg.value, item.amount); // ghi/phát sự kiện
    }

    // ------------------------ Hàm getLock() - Xem thông tin khoản khóa ------------------
    // Lock memory: Trả về cấu trúc Lock trong bộ nhớ tạm
    function getLock(uint256 lockId) external view returns (Lock memory) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID"); // Check ID hợp lệ
        return locks[lockId]; // Tra về thông tin khoản khóa có ID tương ứng
    }

    function remainingTime(uint256 lockId) external view returns (uint256) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID");
        if (block.timestamp >= locks[lockId].unlockTime) return 0;
        return locks[lockId].unlockTime - block.timestamp;
    }

    function getBalance(uint256 lockId) external view returns (uint256) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID");
        if (locks[lockId].withdrawn) return 0;
        return locks[lockId].amount;
    }

    function getUserLocks(
        address user
    ) external view returns (uint256[] memory, uint256[] memory) {
        return (createdLocks[user], receivedLocks[user]);
    }

    function getContractBalance() external view returns (uint256) {
        return address(this).balance;
    }
}
