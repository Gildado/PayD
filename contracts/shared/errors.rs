/// Shared error code constants for Soroban contracts.
///
/// These constants define common error codes used across PayD contracts.
/// Each contract maintains its own error enum but should use these codes
/// to ensure consistency and avoid code duplication.
///
/// # Error Code Allocation
///
/// - **1**: AlreadyInitialized - Contract has been initialized already
/// - **2**: NotInitialized - Contract has not been initialized
/// - **3**: Unauthorized - Caller is not authorized for this operation
/// - **7-21**: Contract-specific paused/status errors (see individual contracts)
///
/// # Usage Example
///
/// ```ignore
/// use crate::shared::errors::*;
///
/// #[contracterror]
/// pub enum ContractError {
///     AlreadyInitialized = ERR_ALREADY_INITIALIZED,
///     NotInitialized = ERR_NOT_INITIALIZED,
///     Unauthorized = ERR_UNAUTHORIZED,
///     // ... contract-specific errors ...
/// }
/// ```

/// Contract has been initialized already
pub const ERR_ALREADY_INITIALIZED: u32 = 1;

/// Contract has not been initialized yet
pub const ERR_NOT_INITIALIZED: u32 = 2;

/// Caller is not authorized for this operation
pub const ERR_UNAUTHORIZED: u32 = 3;

/// Contract is paused — common prefix for pause-related errors
/// Individual contracts assign their own codes (7, 8, 11, 14, 17, etc.)
pub const BASE_ERR_PAUSED: u32 = 7;
