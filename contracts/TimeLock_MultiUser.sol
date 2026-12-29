// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract TimeLock {
    // Cấu trúc của một khoản khóa
    struct Lock {
        address owner; // Địa chỉ ví của người tạo và gửi tiền
        address payable beneficiary;
        uint256 amount;
        uint256 unlockTime;
        bool withdrawn;
    }

    // Tổng số khoản khóa đã tạo
    uint256 public lockCount;

    // Quản lý các khoản khóa theo ID
    mapping(uint256 => Lock) private locks;

    // Danh sách khoản khóa của người gửi
    mapping(address => uint256[]) private createdLocks;

    // Danh sách khoản khóa của người thụ hưởng
    mapping(address => uint256[]) private receivedLocks;

    // Khai báo sự kiện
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

    // Tạo khoản khóa mới
    function createLock(
        address payable beneficiary,
        uint256 delaySeconds
    ) external payable returns (uint256) {
        require(msg.value > 0, "No ETH");
        require(delaySeconds > 0, "Invalid delay");
        require(beneficiary != address(0), "Invalid beneficiary");
        require(beneficiary != address(this), "Invalid beneficiary");

        lockCount++;

        locks[lockCount] = Lock({
            owner: msg.sender,
            beneficiary: beneficiary,
            amount: msg.value,
            unlockTime: block.timestamp + delaySeconds,
            withdrawn: false
        });

        createdLocks[msg.sender].push(lockCount);
        receivedLocks[beneficiary].push(lockCount);

        emit LockCreated(
            lockCount,
            msg.sender,
            beneficiary,
            msg.value,
            locks[lockCount].unlockTime
        );

        return lockCount;
    }

    // Rút tiền sau khi hết thời gian khóa
    function withdraw(uint256 lockId) external {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID");

        Lock storage item = locks[lockId];

        require(msg.sender == item.beneficiary, "Not beneficiary");
        require(block.timestamp >= item.unlockTime, "Still locked");
        require(!item.withdrawn, "Already withdrawn");

        item.withdrawn = true;

        (bool success, ) = item.beneficiary.call{value: item.amount}("");

        require(success, "Transfer failed");

        emit Withdrawn(lockId, item.beneficiary, item.amount);
    }

    // Xem thông tin khoản khóa theo ID
    function getLock(uint256 lockId) external view returns (Lock memory) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID");
        return locks[lockId];
    }

    // Kiểm tra thời gian khóa còn lại
    function remainingTime(uint256 lockId) external view returns (uint256) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID");

        if (block.timestamp >= locks[lockId].unlockTime) return 0;

        return locks[lockId].unlockTime - block.timestamp;
    }

    // Kiểm tra số dư còn khóa của một khoản
    function getBalance(uint256 lockId) external view returns (uint256) {
        require(lockId > 0 && lockId <= lockCount, "Invalid lock ID");

        if (locks[lockId].withdrawn) return 0;

        return locks[lockId].amount;
    }

    // Xem danh sách khoản khóa liên quan đến người dùng
    function getUserLocks(
        address user
    ) external view returns (uint256[] memory, uint256[] memory) {
        return (createdLocks[user], receivedLocks[user]);
    }

    // Xem toàn bộ số dư của hợp đồng
    function getContractBalance() external view returns (uint256) {
        return address(this).balance;
    }
}
